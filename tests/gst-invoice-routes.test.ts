import { beforeEach, describe, expect, it, vi } from "vitest";

const TENANT_A = "kprupvc";
const TENANT_B = "venkateshwara";
const calls: Array<{ op: string; path: string; args: any[] }> = [];

let currentSession: any = { role: "customer", email: "kpr@example.com", client_id: TENANT_A };
let currentGate: any = { ok: true, clientId: TENANT_A };

const config = {
  companyName: "KPR UPVC Windows",
  companyAddress: "Plot 33, Hyderabad",
  gstNumber: "36AAQFK269C1Z1",
};

const supaGetSpy = vi.fn(async (path: string, ...args: any[]) => {
  calls.push({ op: "get", path, args });
  if (path === "clients") return [{ config }];
  return [];
});

const supaPostSpy = vi.fn(async (path: string, ...args: any[]) => {
  calls.push({ op: "post", path, args });
  if (path === "rpc/get_next_gst_invoice_number") return "KPRUPVC/2026-2027/0007";
  return [{ id: "invoice-1", invoice_number: args[0]?.invoice_number }];
});

const supaGetAllPagedSpy = vi.fn(async (path: string, ...args: any[]) => {
  calls.push({ op: "paged", path, args });
  return { rows: [], truncated: false };
});

vi.mock("@/lib/supabase", () => ({
  isServiceKeyConfigured: () => true,
  supaGet: supaGetSpy,
  supaPost: supaPostSpy,
  supaCount: vi.fn(async () => 0),
  supaGetAllPaged: supaGetAllPagedSpy,
}));

vi.mock("@/lib/session", () => ({
  getSession: async () => currentSession,
}));

vi.mock("@/lib/tenant", () => ({
  resolveTenant: () => ({ ok: true, clientId: TENANT_A, isAdmin: false }),
}));

vi.mock("@/lib/tiers", () => ({
  requireTier: async () => ({ ok: true }),
}));

vi.mock("@/lib/console-auth", () => ({
  requireConsoleSession: async () => currentGate,
  consoleJson: (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
}));

beforeEach(() => {
  calls.length = 0;
  vi.clearAllMocks();
  currentSession = { role: "customer", email: "kpr@example.com", client_id: TENANT_A };
  currentGate = { ok: true, clientId: TENANT_A };
});

async function request(url: string, init?: RequestInit) {
  const { NextRequest } = await import("next/server");
  return new NextRequest(url, init as any);
}

function jsonInit(body: unknown) {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

describe("GET /api/gst_invoices/number", () => {
  it("calls the RPC with its declared cid argument and session tenant", async () => {
    const { GET } = await import("@/../app/api/gst_invoices/number/route");
    const response = await GET(await request("http://x/api/gst_invoices/number?client_id=" + TENANT_B));

    expect(response.status).toBe(200);
    expect(supaPostSpy).toHaveBeenCalledWith("rpc/get_next_gst_invoice_number", { cid: TENANT_A });
    expect(await response.json()).toEqual({ invoice_number: "KPRUPVC/2026-2027/0007" });
  });
});

describe("POST /api/console/invoices", () => {
  it("uses sequential numbering, preserves GST 0, and snapshots supplier fields from the tenant config", async () => {
    const { POST } = await import("@/../app/api/console/invoices/route");
    const response = await POST(await request("http://x/api/console/invoices", jsonInit({
      client_id: TENANT_B,
      buyer_name: "Customer",
      taxable_value: 1000,
      gst_rate: 0,
    })));

    expect(response.status).toBe(201);
    const insert = calls.find((call) => call.op === "post" && call.path === "gst_invoices");
    expect(insert?.args[0]).toMatchObject({
      client_id: TENANT_A,
      invoice_number: "KPRUPVC/2026-2027/0007",
      supplier_company_name: "KPR UPVC Windows",
      supplier_address: "Plot 33, Hyderabad",
      supplier_gstin: "36AAQFK269C1Z1",
      supplier_state: "Telangana",
      supplier_state_code: "36",
      place_of_supply_code: "36",
      taxable_value: 1000,
      cgst_rate: 0,
      sgst_rate: 0,
      igst_rate: 0,
      grand_total: 1000,
      amount_in_words: expect.stringContaining("ONE THOUSAND"),
    });
    expect(supaPostSpy).toHaveBeenCalledWith("rpc/get_next_gst_invoice_number", { cid: TENANT_A });
    expect(JSON.stringify(calls)).not.toContain(TENANT_B);
  });

  it("rejects negative taxable values and out-of-range GST rates before numbering or insert", async () => {
    const { POST } = await import("@/../app/api/console/invoices/route");

    const negative = await POST(await request("http://x/api/console/invoices", jsonInit({
      buyer_name: "Customer",
      taxable_value: -1,
      gst_rate: 18,
    })));
    expect(negative.status).toBe(400);
    expect(await negative.json()).toEqual({ error: "Taxable value must be a non-negative number" });
    expect(supaPostSpy).not.toHaveBeenCalled();

    const invalidRate = await POST(await request("http://x/api/console/invoices", jsonInit({
      buyer_name: "Customer",
      taxable_value: 100,
      gst_rate: 101,
    })));
    expect(invalidRate.status).toBe(400);
    expect(await invalidRate.json()).toEqual({ error: "GST rate must be between 0 and 100" });
    expect(supaPostSpy).not.toHaveBeenCalled();
  });

  it("uses a visibly non-sequential fallback when the numbering RPC is unavailable", async () => {
    supaPostSpy.mockRejectedValueOnce(new Error("RPC unavailable"));
    const { POST } = await import("@/../app/api/console/invoices/route");
    const response = await POST(await request("http://x/api/console/invoices", jsonInit({
      buyer_name: "Customer",
      taxable_value: 100,
      gst_rate: 18,
    })));

    expect(response.status).toBe(201);
    const insert = calls.find((call) => call.op === "post" && call.path === "gst_invoices");
    expect(insert?.args[0]?.invoice_number).toMatch(/^GST\/\d{8}\/\d{4}$/);
  });
});

describe("GST report quotation status filters", () => {
  const expectedStatuses = "in.(won,approved,in_production,dispatched,installed,invoiced,paid)";

  it("includes all taxable quotation lifecycle statuses in GSTR-1", async () => {
    const { GET } = await import("@/../app/api/console/reports/gstr1/route");
    const response = await GET(await request("http://x/api/console/reports/gstr1?from=2026-12-01&to=2026-12-10"));
    expect(response.status).toBe(200);
    const query = calls.find((call) => call.op === "paged" && call.path === "quotation_money");
    expect(query?.args[0]).toMatchObject({ client_id: "eq." + TENANT_A, status: expectedStatuses });
  });

  it("includes all taxable quotation lifecycle statuses in GSTR-3B", async () => {
    const { GET } = await import("@/../app/api/console/reports/gstr3b/route");
    const response = await GET(await request("http://x/api/console/reports/gstr3b?from=2026-12-01&to=2026-12-10"));
    expect(response.status).toBe(200);
    const query = calls.find((call) => call.op === "paged" && call.path === "quotation_money");
    expect(query?.args[0]).toMatchObject({ client_id: "eq." + TENANT_A, status: expectedStatuses });
  });
});
