import { NextRequest } from "next/server";
import { requireConsoleSession, consoleJson } from "@/lib/console-auth";
import { supaGet } from "@/lib/supabase";
import { quotationTotals } from "@/lib/pricing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DETAIL_SELECT =
  "id,client_id,quote_no,date,created_at,customer_name,contact_no,email,address,reference," +
  "supplier_company,status,transport_cost,include_gst,gst_percentage,is_interstate,advance_paid," +
  "measured_items(id,code,description,glass,width,height,units,rate,created_at)," +
  "unmeasured_items(id,description,units,rate,created_at)";

function num(value: unknown, fallback = 0): number {
  if (value === null || value === undefined || value === "") return fallback;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function sortByCreatedAt(rows: unknown): any[] {
  return (Array.isArray(rows) ? rows : []).slice().sort((a: any, b: any) =>
    String(a?.created_at || "").localeCompare(String(b?.created_at || "")),
  );
}

function looksLikeUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

/**
 * Read-only quotation data for the customizer preview.
 * Accepts either the UUID used by the existing editor or the customer-facing
 * quotation number, without changing the existing quotation API contract.
 */
export async function GET(request: NextRequest) {
  try {
    const gate = await requireConsoleSession(request);
    if (!gate.ok || !gate.clientId) return gate.error;

    const query = String(request.nextUrl.searchParams.get("query") || "").trim();
    if (!query) return consoleJson({ error: "A quotation ID or quotation number is required" }, 400);

    // Never send a human quote number through the UUID column. PostgreSQL
    // rejects `id=eq.KPRUPVC-...` with 22P02 before a quote-number fallback can
    // run, which used to surface as the vague "Sync request was rejected" UI.
    const rows = await supaGet("quotations", {
      [looksLikeUuid(query) ? "id" : "quote_no"]: `eq.${query}`,
      client_id: `eq.${gate.clientId}`,
      select: DETAIL_SELECT,
      limit: 1,
    });
    if (!Array.isArray(rows) || rows.length === 0) return consoleJson({ error: "Quotation not found" }, 404);

    const q = rows[0];
    const measuredRaw = sortByCreatedAt(q.measured_items);
    const unmeasuredRaw = sortByCreatedAt(q.unmeasured_items);
    const measured = measuredRaw.map((item: any) => ({
      id: String(item.id || ""),
      code: String(item.code || ""),
      description: String(item.description || ""),
      glass: String(item.glass || ""),
      width: num(item.width),
      height: num(item.height),
      units: num(item.units, 1),
      rate: num(item.rate),
    }));
    const unmeasured = unmeasuredRaw.map((item: any) => ({
      id: String(item.id || ""),
      description: String(item.description || ""),
      units: num(item.units, 1),
      rate: num(item.rate),
    }));

    const clients = await supaGet("clients", {
      id: `eq.${gate.clientId}`,
      select: "config",
      limit: 1,
    });
    const config = Array.isArray(clients) && clients[0]?.config
      ? (typeof clients[0].config === "string" ? JSON.parse(clients[0].config) : clients[0].config)
      : {};

    return consoleJson({
      quotation: {
        id: String(q.id || ""),
        client_id: String(q.client_id || gate.clientId),
        quote_no: String(q.quote_no || ""),
        date: q.date || q.created_at || null,
        customer_name: String(q.customer_name || ""),
        contact_no: String(q.contact_no || ""),
        email: String(q.email || ""),
        address: String(q.address || ""),
        reference: String(q.reference || ""),
        supplier_company: String(q.supplier_company || ""),
        status: String(q.status || "draft").toLowerCase(),
        transport_cost: num(q.transport_cost),
        include_gst: q.include_gst === true,
        gst_percentage: num(q.gst_percentage),
        is_interstate: q.is_interstate === true,
        advance_paid: num(q.advance_paid),
      },
      measured_items: measured,
      unmeasured_items: unmeasured,
      totals: quotationTotals(q, measured, unmeasured),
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
  } catch (error: any) {
    console.error("PDF customizer quotation GET failed", error);
    return consoleJson({ error: String(error?.message || "Unable to load quotation") }, 500);
  }
}
