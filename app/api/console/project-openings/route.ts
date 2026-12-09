import { NextRequest } from "next/server";
import { requireConsoleSession, consoleJson } from "@/lib/console-auth";
import { supaGet, supaPost, supaPatch } from "@/lib/supabase";
import { buildBom, type WindowConfig } from "@/lib/bom-engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/console/project-openings?project_name= — list openings for project merge (Eva Total Area)
// POST — save opening with window_json/bom_json

export async function GET(request: NextRequest) {
  try {
    const gate = await requireConsoleSession(request);
    if (!gate.ok) return gate.error;
    const project = new URL(request.url).searchParams.get("project_name")?.trim().slice(0, 100);
    const filters: Record<string, string> = {};
    if (project) filters.project_name = "eq." + project;
    const rows = await supaGet("project_openings", {
      client_id: "eq." + gate.clientId,
      ...filters,
      select: "id,project_name,opening_code,window_json,bom_json,created_at",
      order: "created_at.desc",
      limit: 50,
    });
    return consoleJson({ rows: Array.isArray(rows) ? rows : [] });
  } catch (e: any) { return consoleJson({ error: String(e?.message ?? e) }, 500); }
}

export async function POST(request: NextRequest) {
  try {
    let body: any = {};
    try { body = await request.json(); } catch { return consoleJson({ error: "Invalid JSON" }, 400); }
    const gate = await requireConsoleSession(request, body?.client_id);
    if (!gate.ok) return gate.error;
    const project = String(body?.project_name || "").trim().slice(0, 100);
    const code = String(body?.opening_code || "01").trim().slice(0, 20);
    const window_json = body?.window_json;
    const bom_json = body?.bom_json || null;
    const quotationId = String(body?.quotation_id || "").trim();
    if (!project || !window_json) return consoleJson({ error: "project_name and window_json required" }, 400);
    if (quotationId) {
      const owner = await supaGet("quotations", {
        id: "eq." + quotationId,
        client_id: "eq." + gate.clientId,
        select: "id",
        limit: 1,
      });
      if (!Array.isArray(owner) || owner.length === 0) return consoleJson({ error: "Quotation not found" }, 404);
    }
    const inserted = await supaPost("project_openings", {
      client_id: gate.clientId,
      project_name: project,
      opening_code: code,
      quotation_id: quotationId || null,
      window_json,
      bom_json,
    });
    const row = Array.isArray(inserted) ? inserted[0] : inserted;
    return consoleJson({ opening: row }, 201);
  } catch (e: any) { return consoleJson({ error: String(e?.message ?? e) }, 500); }
}

/** Apply a tenant-scoped global edit to every selected opening in a project. */
export async function PATCH(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    if (!body) return consoleJson({ error: "Invalid JSON" }, 400);
    const gate = await requireConsoleSession(request, body?.client_id);
    if (!gate.ok) return gate.error;
    const project = String(body.project_name || "").trim().slice(0, 100);
    if (!project) return consoleJson({ error: "project_name required" }, 400);
    const ids = Array.isArray(body.opening_ids) ? body.opening_ids.filter((v: any) => typeof v === "string") : [];
    const rows = await supaGet("project_openings", {
      client_id: "eq." + gate.clientId,
      project_name: "eq." + project,
      ...(ids.length ? { id: "in.(" + ids.join(",") + ")" } : {}),
      select: "id,window_json,bom_json",
      limit: 500,
    });
    const updates = body.updates && typeof body.updates === "object" ? body.updates : {};
    for (const row of Array.isArray(rows) ? rows : []) {
      const windowJson = { ...(row.window_json || {}) };
      if (updates.glassSpec !== undefined) windowJson.glassSpec = String(updates.glassSpec).slice(0, 100);
      if (updates.system !== undefined) windowJson.system = String(updates.system).slice(0, 120);
      if (updates.hardwareTier !== undefined) windowJson.hardwareTier = String(updates.hardwareTier).slice(0, 40);
      const patchBody: Record<string, any> = { window_json: windowJson };
      const width = Number(windowJson.width ?? windowJson.w);
      const height = Number(windowJson.height ?? windowJson.h);
      if (width >= 300 && height >= 300 && windowJson.type) {
        patchBody.bom_json = buildBom({ ...windowJson, width, height } as WindowConfig);
      }
      await supaPatch("project_openings", { id: "eq." + row.id, client_id: "eq." + gate.clientId }, patchBody);
    }
    return consoleJson({ ok: true, updated: Array.isArray(rows) ? rows.length : 0 });
  } catch (e: any) { return consoleJson({ error: String(e?.message ?? e) }, 500); }
}
