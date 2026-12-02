import { NextRequest, NextResponse } from "next/server";
import { requireConsoleSession, consoleJson } from "@/lib/console-auth";
import { supaGet } from "@/lib/supabase";
import { quotationTotals } from "@/lib/pricing";
import { buildQuotationPdf, type QuotationPdfData } from "@/lib/quotation-pdf";
import { normalizePdfLayout, PDF_LAYOUT_CONFIG_KEY } from "@/lib/pdf-customizer";
import type { ClientConfig } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function num(value: unknown, fallback = 0): number {
  if (value === null || value === undefined || value === "") return fallback;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function cleanFilename(value: unknown): string {
  return String(value || "draft").replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 80) || "draft";
}

/** Generate a customized generic quotation without changing the existing PDF endpoint. */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null) as {
      quotation_id?: string;
      client_id?: string;
      include_cad?: boolean;
      layout?: unknown;
    } | null;
    const gate = await requireConsoleSession(request, body?.client_id ?? null);
    if (!gate.ok || !gate.clientId) return gate.error;

    const quotationId = String(body?.quotation_id || "").trim();
    if (!quotationId) return consoleJson({ error: "quotation_id is required" }, 400);

    const rows = await supaGet("quotations", {
      id: `eq.${quotationId}`,
      client_id: `eq.${gate.clientId}`,
      select:
        "id,quote_no,date,created_at,customer_name,contact_no,email,address,reference," +
        "supplier_company,transport_cost,include_gst,gst_percentage,is_interstate,advance_paid,status," +
        "measured_items(id,code,description,glass,width,height,units,rate)," +
        "unmeasured_items(id,description,units,rate)",
      limit: 1,
    });
    if (!Array.isArray(rows) || rows.length === 0) return consoleJson({ error: "Quotation not found" }, 404);
    const q = rows[0];

    const normalizedClient = String(gate.clientId).toLowerCase().replace(/[^a-z0-9]/g, "");
    if (normalizedClient.includes("vaishnavi")) {
      return consoleJson({ error: "The Vaishnavi branded estimate uses a locked SVG template and is not editable in this module yet." }, 422);
    }

    const clients = await supaGet("clients", {
      id: `eq.${gate.clientId}`,
      select: "config",
      limit: 1,
    });
    const config: ClientConfig = Array.isArray(clients) && clients[0]?.config
      ? (typeof clients[0].config === "string" ? JSON.parse(clients[0].config) : clients[0].config)
      : { clientId: gate.clientId } as any;

    const measured = (q.measured_items || []).map((m: any) => ({
      code: String(m.code || ""),
      description: String(m.description || ""),
      glass: String(m.glass || ""),
      width: num(m.width),
      height: num(m.height),
      units: num(m.units, 1),
      rate: num(m.rate),
    }));
    const unmeasured = (q.unmeasured_items || []).map((u: any) => ({
      description: String(u.description || ""),
      units: num(u.units, 1),
      rate: num(u.rate),
    }));
    const totals = quotationTotals(q, measured, unmeasured);

    // A caller may send a one-off layout for this download. When it does not,
    // fall back to the tenant template saved by the customizer so API callers
    // and the console button share the same persisted behaviour.
    let savedLayout: unknown = undefined;
    if (!body?.layout || typeof body.layout !== "object") {
      const layoutRows = await supaGet("client_config_dynamic", {
        client_id: `eq.${gate.clientId}`,
        config_key: `eq.${PDF_LAYOUT_CONFIG_KEY}`,
        select: "config_value",
        limit: 1,
      });
      const raw = Array.isArray(layoutRows) && layoutRows[0]?.config_value;
      savedLayout = raw?.layout ?? raw;
    }

    const pdfData: QuotationPdfData = {
      quoteNo: String(q.quote_no || ""),
      date: q.date || q.created_at || new Date(),
      customerName: String(q.customer_name || ""),
      contactNo: String(q.contact_no || ""),
      email: String(q.email || ""),
      address: String(q.address || ""),
      reference: String(q.reference || ""),
      supplierCompany: String(q.supplier_company || ""),
      measured,
      unmeasured,
      totals,
      clientId: String(gate.clientId),
      isInterstate: q.is_interstate === true,
      companyName: String(config.companyName || config.appName || gate.clientId),
      companyAddress: String(config.companyAddress || ""),
      companyProprietor: String(config.companyProprietor || ""),
      companyContact: String(config.companyContact || ""),
      gstNumber: String(config.gstNumber || ""),
      bankName: String(config.bankName || ""),
      bankBranch: String(config.bankBranch || ""),
      bankAccountNo: String(config.bankAccountNo || ""),
      bankIfsc: String(config.bankIfsc || ""),
      termsAndConditions: Array.isArray(config.termsAndConditions) ? config.termsAndConditions.map(String) : [],
      logoUrl: String(config.invoiceTopLogoUrl || config.logoUrl || ""),
      watermarkUrl: String(config.invoiceBackgroundLogoUrl || config.logoUrl || ""),
      includeCad: body?.include_cad !== false,
      layout: normalizePdfLayout(body?.layout ?? savedLayout),
    };

    const bytes = await buildQuotationPdf(pdfData);
    return new NextResponse(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="quotation_${cleanFilename(q.quote_no || quotationId)}_custom.pdf"`,
        "Cache-Control": "private, no-store, max-age=0",
      },
    });
  } catch (error: any) {
    console.error("PDF customizer render failed", error);
    return consoleJson({ error: String(error?.message || "Unable to render customized PDF") }, 500);
  }
}
