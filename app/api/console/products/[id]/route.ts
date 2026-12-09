import { NextRequest } from "next/server";
import { requireConsoleSession, consoleJson } from "@/lib/console-auth";
import { supaGet, supaPatch } from "@/lib/supabase";
import { productWriteSchema, formatZodError } from "@/lib/console-schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function owns(id: string, clientId: string) {
  const rows = await supaGet("products", { id: "eq." + id, client_id: "eq." + clientId, soft_deleted: "eq.false", select: "id", limit: 1 });
  return Array.isArray(rows) && rows.length > 0;
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await request.json().catch(() => null);
    if (!body) return consoleJson({ error: "Invalid JSON" }, 400);
    const gate = await requireConsoleSession(request, body?.client_id);
    if (!gate.ok) return gate.error;
    const { id } = await params;
    if (!(await owns(id, gate.clientId!))) return consoleJson({ error: "Not found" }, 404);
    const parsed = productWriteSchema.safeParse(body);
    if (!parsed.success) return consoleJson({ error: "Validation failed", fields: formatZodError(parsed.error) }, 400);
    const d = parsed.data;
    await supaPatch("products", { id: "eq." + id, client_id: "eq." + gate.clientId }, { name: d.name, category: d.category, description: d.description, price: d.price, unit: d.unit || "SFT" });
    return consoleJson({ ok: true, id });
  } catch (e: any) {
    return consoleJson({ error: String(e?.message ?? e) }, 500);
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const gate = await requireConsoleSession(request);
    if (!gate.ok) return gate.error;
    const { id } = await params;
    if (!(await owns(id, gate.clientId!))) return consoleJson({ error: "Not found" }, 404);
    await supaPatch("products", { id: "eq." + id, client_id: "eq." + gate.clientId }, { soft_deleted: true });
    return consoleJson({ ok: true, id });
  } catch (e: any) {
    return consoleJson({ error: String(e?.message ?? e) }, 500);
  }
}
