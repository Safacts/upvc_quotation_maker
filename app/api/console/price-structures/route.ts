import { NextRequest } from "next/server";
import { requireConsoleSession, consoleJson } from "@/lib/console-auth";
import { supaGet, supaPatch } from "@/lib/supabase";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const elementPatch = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(200).optional(),
  rate_text: z.string().trim().max(40).optional(),
  formula: z.string().trim().max(1000).optional(),
  show_in_quote: z.boolean().optional(),
  show_in_report: z.boolean().optional(),
});

export async function GET(request: NextRequest) {
  try {
    const gate = await requireConsoleSession(request);
    if (!gate.ok) return gate.error;
    const structures = await supaGet("price_structures", { client_id: "eq." + gate.clientId, select: "id,name,eva_price_structure_id,is_default,created_at", order: "is_default.desc,name.asc" });
    const rows = Array.isArray(structures) ? structures : [];
    const ids = rows.map((r: any) => r.id).filter(Boolean);
    const elements = ids.length ? await supaGet("price_elements", { structure_id: "in.(" + ids.join(",") + ")", select: "id,structure_id,ord,name,formula,rate_text,calculation_type_id,effect_on_total,show_in_quote,show_in_report", order: "ord.asc" }) : [];
    const byStructure: Record<string, any[]> = {};
    for (const e of Array.isArray(elements) ? elements : []) (byStructure[e.structure_id] ||= []).push(e);
    return consoleJson({ rows: rows.map((r: any) => ({ ...r, elements: byStructure[r.id] || [] })) });
  } catch (e: any) {
    return consoleJson({ error: String(e?.message ?? e) }, 500);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    if (!body) return consoleJson({ error: "Invalid JSON" }, 400);
    const gate = await requireConsoleSession(request, body?.client_id);
    if (!gate.ok) return gate.error;
    const structureId = String(body.structure_id || "").trim();
    if (!z.string().uuid().safeParse(structureId).success) return consoleJson({ error: "Valid structure_id UUID required" }, 400);
    const owned = await supaGet("price_structures", { id: "eq." + structureId, client_id: "eq." + gate.clientId, select: "id", limit: 1 });
    if (!Array.isArray(owned) || !owned.length) return consoleJson({ error: "Not found" }, 404);
    const structurePatch: Record<string, any> = {};
    if (body.name !== undefined) structurePatch.name = String(body.name).trim().slice(0, 200);
    if (body.is_default !== undefined) structurePatch.is_default = Boolean(body.is_default);
    if (Object.keys(structurePatch).length) await supaPatch("price_structures", { id: "eq." + structureId, client_id: "eq." + gate.clientId }, structurePatch);
    const elements = Array.isArray(body.elements) ? body.elements : [];
    for (const raw of elements) {
      const parsed = elementPatch.safeParse(raw);
      if (!parsed.success) return consoleJson({ error: "Invalid price element" }, 400);
      const e = parsed.data;
      const ownedElement = await supaGet("price_elements", { id: "eq." + e.id, structure_id: "eq." + structureId, select: "id", limit: 1 });
      if (!Array.isArray(ownedElement) || !ownedElement.length) return consoleJson({ error: "Price element not found" }, 404);
      const patch: Record<string, any> = {};
      for (const key of ["name", "rate_text", "formula", "show_in_quote", "show_in_report"] as const) if (e[key] !== undefined) patch[key] = e[key];
      if (Object.keys(patch).length) await supaPatch("price_elements", { id: "eq." + e.id, structure_id: "eq." + structureId }, patch);
    }
    return consoleJson({ ok: true, structure_id: structureId, updated_elements: elements.length });
  } catch (e: any) {
    return consoleJson({ error: String(e?.message ?? e) }, 500);
  }
}
