import { NextRequest } from "next/server";
import { requireConsoleSession, consoleJson } from "@/lib/console-auth";
import { supaGet, supaPost, supaPatch, supaDelete } from "@/lib/supabase";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const catalogSchema = z.object({
  code: z.string().trim().min(1).max(80), name: z.string().trim().min(1).max(200),
  stock_mm: z.coerce.number().int().positive().max(20000), color: z.string().trim().max(50).default("WHITE"),
  system: z.string().trim().max(120).default("PROMINANCE INVENTA"),
  kind: z.enum(["profile", "ri", "hardware", "glass"]),
});

export async function GET(request: NextRequest) {
  try {
    const gate = await requireConsoleSession(request);
    if (!gate.ok) return gate.error;
    const url = new URL(request.url);
    const system = (url.searchParams.get("system") || "").trim();
    const kind = (url.searchParams.get("kind") || "").trim();
    const filters: Record<string, string> = { client_id: "eq." + gate.clientId };
    if (system) filters.system = "eq." + system;
    if (kind) filters.kind = "eq." + kind;
    const rows = await supaGet("profile_catalog", { ...filters, select: "id,code,name,stock_mm,color,system,kind,created_at", order: "system.asc,kind.asc,code.asc", limit: 500 });
    return consoleJson({ rows: Array.isArray(rows) ? rows : [] });
  } catch (e: any) { return consoleJson({ error: String(e?.message ?? e) }, 500); }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    if (!body) return consoleJson({ error: "Invalid JSON" }, 400);
    const gate = await requireConsoleSession(request, body?.client_id);
    if (!gate.ok) return gate.error;
    const parsed = catalogSchema.safeParse(body);
    if (!parsed.success) return consoleJson({ error: "Validation failed" }, 400);
    const inserted = await supaPost("profile_catalog", { ...parsed.data, client_id: gate.clientId });
    return consoleJson({ profile: Array.isArray(inserted) ? inserted[0] : inserted }, 201);
  } catch (e: any) { return consoleJson({ error: String(e?.message ?? e) }, 500); }
}

export async function PATCH(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    if (!body) return consoleJson({ error: "Invalid JSON" }, 400);
    const gate = await requireConsoleSession(request, body?.client_id);
    if (!gate.ok) return gate.error;
    const id = String(body.id || "").trim();
    if (!z.string().uuid().safeParse(id).success) return consoleJson({ error: "Valid id UUID required" }, 400);
    const parsed = catalogSchema.partial().safeParse(body);
    if (!parsed.success) return consoleJson({ error: "Validation failed" }, 400);
    const owned = await supaGet("profile_catalog", { id: "eq." + id, client_id: "eq." + gate.clientId, select: "id", limit: 1 });
    if (!Array.isArray(owned) || !owned.length) return consoleJson({ error: "Not found" }, 404);
    const patch: any = { ...parsed.data }; delete patch.client_id; delete patch.id;
    if (!Object.keys(patch).length) return consoleJson({ error: "No fields to update" }, 400);
    await supaPatch("profile_catalog", { id: "eq." + id, client_id: "eq." + gate.clientId }, patch);
    return consoleJson({ ok: true, id });
  } catch (e: any) { return consoleJson({ error: String(e?.message ?? e) }, 500); }
}

export async function DELETE(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const gate = await requireConsoleSession(request, body?.client_id);
    if (!gate.ok) return gate.error;
    const id = String(body.id || new URL(request.url).searchParams.get("id") || "").trim();
    if (!z.string().uuid().safeParse(id).success) return consoleJson({ error: "Valid id UUID required" }, 400);
    const owned = await supaGet("profile_catalog", { id: "eq." + id, client_id: "eq." + gate.clientId, select: "id", limit: 1 });
    if (!Array.isArray(owned) || !owned.length) return consoleJson({ error: "Not found" }, 404);
    await supaDelete("profile_catalog", { id: "eq." + id, client_id: "eq." + gate.clientId });
    return consoleJson({ ok: true, id });
  } catch (e: any) { return consoleJson({ error: String(e?.message ?? e) }, 500); }
}
