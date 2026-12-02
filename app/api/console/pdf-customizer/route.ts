import { NextRequest } from "next/server";
import { requireConsoleSession, consoleError, consoleJson } from "@/lib/console-auth";
import { supaGet, supaPatch, supaPost } from "@/lib/supabase";
import { normalizePdfLayout, PDF_LAYOUT_CONFIG_KEY } from "@/lib/pdf-customizer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET/PATCH the tenant's quotation PDF template.
 *
 * This is intentionally separate from the existing console settings routes:
 * the new customizer can ship and be tested without changing the quotation
 * editor or any existing save flow.
 */

export async function GET(request: NextRequest) {
  try {
    const gate = await requireConsoleSession(request);
    if (!gate.ok || !gate.clientId) return gate.error;

    const rows = await supaGet("client_config_dynamic", {
      client_id: `eq.${gate.clientId}`,
      config_key: `eq.${PDF_LAYOUT_CONFIG_KEY}`,
      select: "config_value,updated_at",
      limit: 1,
    });
    const raw = Array.isArray(rows) && rows[0]?.config_value;
    const layout = normalizePdfLayout(raw?.layout ?? raw);
    const clients = await supaGet("clients", {
      id: `eq.${gate.clientId}`,
      select: "config",
      limit: 1,
    });
    const config = Array.isArray(clients) && clients[0]?.config
      ? (typeof clients[0].config === "string" ? JSON.parse(clients[0].config) : clients[0].config)
      : {};
    return consoleJson({
      layout,
      updated_at: rows?.[0]?.updated_at ?? null,
      branding: {
        companyName: String(config.companyName || config.appName || gate.clientId),
        companyAddress: String(config.companyAddress || ""),
        companyProprietor: String(config.companyProprietor || ""),
        companyContact: String(config.companyContact || ""),
        gstNumber: String(config.gstNumber || ""),
        logoUrl: String(config.invoiceTopLogoUrl || config.logoUrl || ""),
        watermarkUrl: String(config.invoiceBackgroundLogoUrl || config.logoUrl || ""),
        bankName: String(config.bankName || ""),
        bankBranch: String(config.bankBranch || ""),
        bankAccountNo: String(config.bankAccountNo || ""),
        bankIfsc: String(config.bankIfsc || ""),
        termsAndConditions: Array.isArray(config.termsAndConditions) ? config.termsAndConditions.map(String) : [],
      },
    });
  } catch (error) {
    console.error("PDF customizer GET failed", error);
    return consoleError("Unable to load PDF layout");
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null) as { layout?: unknown; client_id?: string } | null;
    const gate = await requireConsoleSession(request, body?.client_id ?? null);
    if (!gate.ok || !gate.clientId) return gate.error;
    if (!body || !body.layout || typeof body.layout !== "object") {
      return consoleError("A PDF layout object is required", 400);
    }

    const layout = normalizePdfLayout(body.layout);
    const existing = await supaGet("client_config_dynamic", {
      client_id: `eq.${gate.clientId}`,
      config_key: `eq.${PDF_LAYOUT_CONFIG_KEY}`,
      select: "id",
      limit: 1,
    });
    const record = {
      client_id: gate.clientId,
      config_key: PDF_LAYOUT_CONFIG_KEY,
      config_value: layout,
      value_type: "json",
    };

    const saved = Array.isArray(existing) && existing[0]?.id
      ? await supaPatch("client_config_dynamic", { id: `eq.${existing[0].id}` }, record)
      : await supaPost("client_config_dynamic", record);

    return consoleJson({ ok: true, layout, updated_at: Array.isArray(saved) ? saved[0]?.updated_at ?? null : null });
  } catch (error) {
    console.error("PDF customizer PATCH failed", error);
    return consoleError("Unable to save PDF layout");
  }
}
