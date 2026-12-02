import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: Array<{ op: string; table: string; qs: any; body?: any }> = [];
const fixtures: Record<string, any> = {};

vi.mock("@/lib/supabase", () => ({
  isServiceKeyConfigured: () => true,
  supaGet: async (table: string, qs: any = {}) => {
    calls.push({ op: "get", table, qs });
    return fixtures[table] ?? [];
  },
  supaPost: async (table: string, body: any) => {
    calls.push({ op: "post", table, qs: {}, body });
    return fixtures[table + ":insert"] ?? [{ id: "batch-1", batch_number: "TEST-BAT-1" }];
  },
  supaPostSafe: async (table: string, body: any) => {
    calls.push({ op: "post", table, qs: {}, body });
    return fixtures[table + ":insert"] ?? [{ id: "batch-1", batch_number: "TEST-BAT-1" }];
  },
  supaPatch: async (table: string, qs: any, body: any) => {
    calls.push({ op: "patch", table, qs, body });
    return [];
  },
  supaGetAllPaged: async (table: string, qs: any = {}) => {
    calls.push({ op: "getPaged", table, qs });
    return { rows: fixtures[table] ?? [], truncated: false };
  },
}));

vi.mock("@/lib/session", () => ({
  getSession: async () => ({
    role: "customer",
    email: "owner@example.com",
    client_id: "newclient99",
  }),
}));

describe("console performance & N+1 regressions", () => {
  beforeEach(() => {
    calls.length = 0;
    for (const k of Object.keys(fixtures)) delete fixtures[k];
    vi.resetModules();
  });

  it("caches LAUNCH_UNLOCK_CLIENTS lookup in requireTier across requests", async () => {
    fixtures.clients = [{ id: "newclient99" }];
    const { requireTier, invalidateTierCache } = await import("@/lib/tiers");

    const r1 = await requireTier("newclient99", "desktop_console");
    const r2 = await requireTier("newclient99", "desktop_console");
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(calls.filter((c) => c.table === "clients")).toHaveLength(1);

    invalidateTierCache();
    await requireTier("newclient99", "desktop_console");
    expect(calls.filter((c) => c.table === "clients")).toHaveLength(2);
  });

  it("batches production_orders assignment into a single supaPatch instead of N+1 loop", async () => {
    fixtures.clients = [{ id: "newclient99" }];
    fixtures.production_orders = [{ id: "po-1" }, { id: "po-2" }, { id: "po-3" }];
    const { POST } = await import("@/../app/api/console/batches/route");
    const { NextRequest } = await import("next/server");

    const res = await POST(
      new NextRequest("http://x/api/console/batches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stage: "cutting", limit: 10 }),
      }) as any,
    );

    expect(res.status).toBe(201);
    const poPatches = calls.filter((c) => c.op === "patch" && c.table === "production_orders");
    expect(poPatches).toHaveLength(1);
    expect(poPatches[0].qs.id).toBe("in.(po-1,po-2,po-3)");
  });

  it("queries quotation_money with id=in.(...) on overdue payments for <=200 quotes", async () => {
    fixtures.clients = [{ id: "newclient99" }];
    fixtures.quotations = [
      { id: "q-1", customer_name: "A", payment_status: "unpaid", amount_paid: 0, date: "2026-12-01" },
      { id: "q-2", customer_name: "A", payment_status: "partial", amount_paid: 100, date: "2026-12-02" },
    ];
    fixtures.quotation_money = [
      { id: "q-1", grand_total: 500 },
      { id: "q-2", grand_total: 400 },
    ];

    const { GET } = await import("@/../app/api/console/payments/overdue/route");
    const { NextRequest } = await import("next/server");
    const res = await GET(new NextRequest("http://x/api/console/payments/overdue") as any);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.summary.total_overdue).toBe(800);
    const moneyCalls = calls.filter((c) => c.table === "quotation_money");
    expect(moneyCalls).toHaveLength(1);
    expect(moneyCalls[0].op).toBe("get");
    expect(moneyCalls[0].qs.id).toBe("in.(q-1,q-2)");
  });

  it("handles bulk status updates across multiple quotations with per-id results", async () => {
    const id1 = "11111111-1111-4111-8111-111111111111";
    const id2 = "22222222-2222-4222-8222-222222222222";
    const id3 = "33333333-3333-4333-8333-333333333333";
    const missing = "99999999-9999-4999-8999-999999999999";
    fixtures.clients = [{ id: "newclient99" }];
    fixtures.quotations = [{ id: id1 }, { id: id2 }, { id: id3 }];
    const { POST } = await import("@/../app/api/console/bulk/route");
    const { NextRequest } = await import("next/server");

    const res = await POST(
      new NextRequest("http://x/api/console/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "status",
          status: "sent",
          ids: [id1, id2, id3, missing],
        }),
      }) as any,
    );

    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.results).toEqual(
      expect.arrayContaining([
        { id: missing, ok: false, error: "not found" },
        { id: id1, ok: true },
        { id: id2, ok: true },
        { id: id3, ok: true },
      ]),
    );
  });
});
