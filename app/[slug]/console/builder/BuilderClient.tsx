"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Compass,
  Printer,
  FileText,
  Layers,
  Scissors,
  SlidersHorizontal,
  CheckCircle2,
  AlertTriangle,
} from "lucide-react";
import { useConsole, useConsoleStatus, useConsoleAction } from "../ConsoleShell";
import { formatMoney, formatSqft } from "@/lib/console-format";
import { sanitizeNumericInput } from "@/lib/console-validators";
import {
  buildBom,
  optimizeCuts,
  STOCK_BAR_MM,
  type WindowConfig,
  type WindowType,
  type BomResult,
  type BomLine,
  type BomPricing,
} from "@/lib/bom-engine";
import { WindowElevationSvg } from "@/lib/window-elevation";
import { calculateRetailPrice } from "@/lib/eva-price-structure";
import { PROMINANCE_INVENTA_3T } from "@/lib/profile-catalog";
import { topologyFromWindowConfig } from "@/lib/window-topology";

const TYPES: Array<{ v: WindowType; label: string; elevationDesc: string }> = [
  { v: "fixed", label: "Fixed Window", elevationDesc: "Fixed Window" },
  { v: "casement_single", label: "Casement 1-sash", elevationDesc: "Casement 1-sash Window" },
  { v: "casement_double", label: "Casement 2-sash", elevationDesc: "Casement 2-sash Window" },
  { v: "casement_fixed_combo", label: "Fixed + Casement", elevationDesc: "Fixed Casement Window" },
  { v: "sliding_2track_2panel", label: "Sliding 2T-2P", elevationDesc: "Sliding 2 Track 2 Panel" },
  { v: "sliding_2track_3panel", label: "Sliding 2T-3P", elevationDesc: "Sliding 2 Track 3 Panel" },
  { v: "sliding_3track", label: "Sliding 3T", elevationDesc: "Sliding 3 Track Window" },
  { v: "french", label: "French Door", elevationDesc: "French Double Door" },
  { v: "ventilator", label: "Ventilator", elevationDesc: "Ventilator Exhaust" },
];

export default function BuilderClient() {
  const { toast } = useConsole();
  const [cfg, setCfg] = useState<WindowConfig>({
    type: "casement_double",
    width: 1800,
    height: 1400,
    system: "PROMINANCE INVENTA CASEMENT SERIES",
    glassSpec: "5-12-5",
    ratePerSqft: 520,
    hardwareTier: "standard",
  });
  const [qty, setQty] = useState(2);
  const [offcuts, setOffcuts] = useState<string>(""); // comma-separated "profileId:length,profileId:length"
  const [rateOptions, setRateOptions] = useState<Array<{ name: string; price: number }>>([]);
  const [inventoryOffcuts, setInventoryOffcuts] = useState<Array<{ profileId: string; lengthMm: number }>>([]);
  const [systems, setSystems] = useState<string[]>([
    "PROMINANCE INVENTA SLIDING SERIES",
    "PROMINANCE INVENTA CASEMENT SERIES",
    "PROMINANCE INVENTA DOOR SERIES",
    "PROMINANCE INVENTA VENTILATOR SERIES",
  ]);
  const [catalog, setCatalog] = useState<any[]>([]);
  const [projectName, setProjectName] = useState("");
  const [projectId, setProjectId] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [customerName, setCustomerName] = useState("Walk-in (Window Builder)");
  const [activeTab, setActiveTab] = useState<"bom" | "glass" | "cuts" | "price">("bom");

  useEffect(() => {
    fetch("/api/console/products?page_size=50", { credentials: "same-origin" })
      .then((r) => r.json())
      .then((j) => {
        const rows = Array.isArray(j?.rows) ? j.rows : Array.isArray(j) ? j : [];
        setRateOptions(
          rows
            .map((x: any) => ({ name: x.name, price: Number(x.price) || 0 }))
            .filter((x: any) => x.price > 0)
            .slice(0, 8),
        );
      })
      .catch(() => {});
    fetch("/api/console/offcuts", { credentials: "same-origin" })
      .then((r) => r.json())
      .then((j) => {
        const rows = Array.isArray(j?.rows) ? j.rows : [];
        setInventoryOffcuts(rows.map((r: any) => ({ profileId: r.profile_code, lengthMm: Number(r.length_mm) })).filter((n: any) => n.profileId && Number.isFinite(n.lengthMm) && n.lengthMm > 0).slice(0, 50));
      })
      .catch(() => {});
    fetch("/api/console/profile-catalog", { credentials: "same-origin" })
      .then((r) => r.json())
      .then((j) => {
        const rows = Array.isArray(j?.rows) ? j.rows : [];
        setCatalog(rows);
        const loadedSystems: string[] = [...new Set(rows.map((r: any) => String(r.system || "").trim()).filter(Boolean) as string[])];
        if (loadedSystems.length) setSystems((current) => [...new Set([...loadedSystems, ...current])]);
      })
      .catch(() => {});
    fetch("/api/console/price-structures", { credentials: "same-origin" })
      .then((r) => r.json())
      .then((j) => {
        const elements = Array.isArray(j?.rows?.[0]?.elements) ? j.rows[0].elements : [];
        const rate = (name: string, fallback: number) => {
          const found = elements.find((e: any) => String(e.name).toLowerCase() === name.toLowerCase());
          const n = Number(found?.rate_text);
          return Number.isFinite(n) ? n : fallback;
        };
        if (elements.length) {
          // Migration 054 seeds Profile Cost (0.9), RI Cost (1), and Glass Cost (1)
          // as Eva formula multipliers (<= 10), not Rs/mm or Rs/sqm unit rates.
          const unitOrMultiplier = (name: string, baseRate: number) => {
            const v = rate(name, 1);
            return v > 10 ? v : baseRate * v;
          };
          const pricing: BomPricing = {
            profileRatePerMm: unitOrMultiplier("Profile Cost", 0.85),
            riRatePerMm: unitOrMultiplier("RI Cost", 0.45),
            glassRatePerSqm: unitOrMultiplier("Glass Cost", 850),
            profileWastagePct: rate("Profile Wastage", 0.9),
            riWastagePct: rate("RI Wastage", 5),
            glassWastagePct: rate("Glass Wastage", 5),
            fabricationPerSqft: rate("Fabrication Labour", 70),
            installationPerSqft: rate("Installation Labour", 50),
            profitPct: rate("Profit", 60),
            transportation: rate("Transportation Cost", 1000),
            loading: rate("Loading And Unloading", 1000),
            gstPct: rate("GST", 18),
          };
          setCfg((current) => ({ ...current, pricing }));
        }
      })
      .catch(() => {});
  }, []);

  const currentType = useMemo(
    () => TYPES.find((t) => t.v === cfg.type) || TYPES[2],
    [cfg.type],
  );

  const bom = useMemo(() => buildBom(cfg), [cfg]);
  
  // Use Eva-grade price breakdown from BOM if available, otherwise fall back to calculateRetailPrice
  const retailPrice = useMemo(() => {
    if (bom.priceBreakdown) {
      return bom.priceBreakdown;
    }
    const profileCost = bom.totalProfileMm * 0.85;
    const riCost = bom.lines.filter((l) => l.kind === "reinforcement").reduce((s, l) => s + l.lengthMm * l.qty, 0) * 0.45;
    const hwCost = bom.price.hardware * qty;
    const glassCost = bom.glass.reduce((s, g) => s + (g.w * g.h) / 1e6 * 850, 0) * qty;
    return calculateRetailPrice({ profileCost, riCost, hwCost, glassCost, areaSqft: bom.sqft * qty });
  }, [bom, qty]);

  // Parse offcuts: "profileId:length,profileId:length" -> [{profileId, lengthMm}]
  const manualOffcuts = useMemo(() => {
    return offcuts
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => {
        const parts = s.split(":");
        if (parts.length === 2) {
          const len = parseInt(parts[1].trim(), 10);
          return Number.isFinite(len) && len > 0 ? { profileId: parts[0].trim(), lengthMm: len } : null;
        }
        // Legacy: just a length, apply to all profiles
        const len = parseInt(s, 10);
        return Number.isFinite(len) && len > 0 ? { profileId: "ANY", lengthMm: len } : null;
      })
      .filter((x): x is { profileId: string; lengthMm: number } => x !== null);
  }, [offcuts]);

  const allOffcuts = useMemo(() => [...inventoryOffcuts, ...manualOffcuts], [inventoryOffcuts, manualOffcuts]);

  // Scale cuts for quantity
  const scaledCuts = useMemo(
    () => bom.cuts.map((c) => ({ ...c, qty: c.qty * qty })),
    [bom.cuts, qty],
  );

  // Run optimizer with profile-specific offcuts
  const opt = useMemo(
    () => optimizeCuts(scaledCuts, STOCK_BAR_MM, allOffcuts),
    [scaledCuts, allOffcuts],
  );

  const barCost = 2850; // Rs per 6m bar
  const barsCost = opt.barsUsed * barCost;
  const wasteRs = (opt.wastePct / 100) * barsCost;
  const savedBars = allOffcuts.length ? opt.offcutReuse : 0;
  const marginGuard =
    (cfg.ratePerSqft ?? 0) < 420
      ? "Loss risk — rate below Rs. 420/sft"
      : (cfg.ratePerSqft ?? 0) < 480
        ? "Thin margin — consider Rs. 520+"
        : "Margin OK";

  // Connect to Console status bar
  useConsoleStatus({
    count: `${currentType.label} • ${cfg.width} × ${cfg.height} mm`,
    total: `${formatMoney(bom.price.total * qty)} (${qty} nos)`,
    hints: [
      { keys: "Ctrl+P", label: "Print Saw Sheet" },
      { keys: "Alt+A", label: "Add to Draft" },
    ],
  });

  async function addToQuote() {
    if (!cfg.width || cfg.width < 300 || !cfg.height || cfg.height < 300) {
      toast("Please enter valid window dimensions (min 300 mm)", "err");
      return;
    }
    try {
      const topology = topologyFromWindowConfig({
        width: cfg.width,
        height: cfg.height,
        type: cfg.type,
        system: cfg.system,
        glassSpec: cfg.glassSpec,
        colour: cfg.colour,
        hardwareTier: cfg.hardwareTier,
      });
      const selectedProject = projectName.trim() || "Walk-in Project";
      const res = await fetch("/api/console/quotations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          customer_name: customerName.trim() || "Walk-in (Window Builder)",
          customer_id: customerId.trim() || null,
          contact_no: "",
          address: "",
          measured_items: [
            {
              width: cfg.width,
              height: cfg.height,
              units: qty,
              rate: cfg.ratePerSqft ?? 520,
              description: `${currentType.label} ${cfg.width}×${cfg.height} mm (${cfg.glassSpec || "5mm"})`,
              glass: cfg.glassSpec || "5mm",
              bom: {
                profile: { system: cfg.system || "", color: cfg.colour || "WHITE" },
                glass: { type: cfg.glassSpec || "5mm", thickness: cfg.glassSpec || "" },
                hardware: bom.lines.filter((line) => line.kind === "hardware").map((line) => ({ name: line.label, quantity: line.qty })),
              },
            },
          ],
          unmeasured_items: [
            {
              description:
                bom.lines
                  .filter((l) => l.kind === "hardware")
                  .map((l) => l.label)
                  .join(", ") || "Hardware & accessories",
              units: qty,
              rate: bom.price.hardware,
            },
          ],
          window_json: { ...cfg, topology },
          bom_json: bom,
          project_name: selectedProject,
          project_id: projectId.trim() || null,
          include_gst: (cfg.pricing?.gstPct ?? 18) > 0,
          gst_percentage: cfg.pricing?.gstPct ?? 18,
        }),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok) throw new Error(j?.error || "Failed to create draft");
      toast(
        `Draft ${j?.quote_no || "created"} — ${formatMoney(bom.price.total * qty)}`,
        "ok",
      );
      // Save opening for project merge + revision snapshot (Eva Total Area) — fire-and-forget
      fetch("/api/console/project-openings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ project_name: selectedProject, project_id: projectId.trim() || null, opening_code: `01-${cfg.width}x${cfg.height}`, window_json: { ...cfg, topology }, bom_json: bom, quotation_id: j?.id || null }),
      }).catch(() => {});
      if (j?.id) {
        fetch("/api/console/revisions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ quotation_id: j.id, snapshot: { cfg, bom, retailPrice, qty, opt } }),
        }).catch(() => {});
      }
    } catch (e: any) {
      toast(e.message, "err");
    }
  }

  function printSawSheet() {
    const w = window.open("", "_blank");
    if (!w) return;
    const rows = opt.bars
      .map(
        (b, i) => {
          const cutsStr = b.cuts.map(c => `${c.lengthMm}mm × ${c.qty}`).join(" + ") || "—";
          return `<tr><td>Bar ${i + 1}</td><td>${cutsStr}</td><td style="text-align:right">${b.offcut} mm offcut</td><td style="text-align:right">${b.wastePct.toFixed(1)}%</td><td>${b.profileId}</td><td>Stock: ${b.stockMm}mm</td></tr>`;
        }
      )
      .join("");
    const labels = scaledCuts
      .map((c, i) => {
        const id = `W-${cfg.width}x${cfg.height}-${i + 1}`;
        const data = encodeURIComponent(id + " | " + c.lengthMm + "mm");
        return `<div style="border:1px solid #e5e7eb;border-radius:8px;padding:10px;text-align:center"><img src="https://api.qrserver.com/v1/create-qr-code/?size=80x80&data=${data}" width="80" height="80" /><div style="font-size:11px;margin-top:4px">${id}</div><div style="font-size:12px;font-weight:700">${c.lengthMm} mm × ${c.qty}</div></div>`;
      })
      .join("");
    w.document.write(
      `<html><head><title>Saw Sheet — ${currentType.label} ${cfg.width}×${cfg.height} mm (×${qty})</title><style>body{font-family:Inter,system-ui;padding:24px} table{width:100%;border-collapse:collapse} th,td{border:1px solid #e5e7eb;padding:8px;font-size:13px} th{background:#f8fafc}</style></head><body><h2>Saw Sheet — ${currentType.label} ${cfg.width}×${cfg.height} mm × ${qty} nos</h2><p>Bars: ${opt.barsUsed} • Waste ${opt.wastePct.toFixed(1)}% • Kerf: 3mm • Tolerance: 10mm • ${marginGuard}</p><table><thead><tr><th>Bar</th><th>Cuts</th><th>Offcut</th><th>Waste</th><th>Profile</th><th>Stock</th></tr></thead><tbody>${rows}</tbody></table><p>Glass: ${bom.glass.map((g) => `${g.qty * qty}× ${g.w}×${g.h} mm ${g.spec}`).join(", ")}</p><h3 style="margin-top:18px">Cutting Barcode Labels</h3><div style="display:grid;grid-template-columns:repeat(4,1fr);gap:10px">${labels}</div><script>window.print()</script></body></html>`,
    );
    w.document.close();
  }

  useConsoleAction("save", addToQuote);
  useConsoleAction("export", printSawSheet);

  return (
    <div style={{ display: "grid", gridTemplateColumns: "360px minmax(0, 1fr)", gap: 14, alignItems: "start" }}>
      {/* LEFT: Window Configuration Card */}
      <div className="vc-card">
        <div className="vc-card-head">
          <span className="vc-card-title">
            <SlidersHorizontal size={13} /> Window Specifications
          </span>
          <span style={{ fontSize: 11, color: "var(--vc-text-dim)" }}>IS 17953</span>
        </div>

        <div style={{ padding: "12px 14px", display: "flex", flexDirection: "column", gap: 10 }}>
          {/* Dimensions */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <div className="vc-field">
              <label className="vc-label">
                Width (mm) <span className="vc-req">*</span>
              </label>
              <input
                type="number"
                className="vc-input vc-num"
                value={cfg.width || ""}
                min={300}
                max={6000}
                onChange={(e) => {
                  const cleaned = sanitizeNumericInput(e.target.value, false);
                  setCfg({ ...cfg, width: parseInt(cleaned || "0", 10) });
                }}
              />
            </div>
            <div className="vc-field">
              <label className="vc-label">
                Height (mm) <span className="vc-req">*</span>
              </label>
              <input
                type="number"
                className="vc-input vc-num"
                value={cfg.height || ""}
                min={300}
                max={3000}
                onChange={(e) => {
                  const cleaned = sanitizeNumericInput(e.target.value, false);
                  setCfg({ ...cfg, height: parseInt(cleaned || "0", 10) });
                }}
              />
            </div>
          </div>

          {/* Window Type */}
          <div className="vc-field">
            <label className="vc-label">Window Profile & Opening</label>
            <select
              className="vc-select"
              value={cfg.type}
              onChange={(e) => setCfg({ ...cfg, type: e.target.value as WindowType })}
            >
              {TYPES.map((t) => (
                <option key={t.v} value={t.v}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>

          {/* Glass Spec */}
          <div className="vc-field">
            <label className="vc-label">Glass Specification</label>
            <input
              className="vc-input"
              value={cfg.glassSpec || ""}
              onChange={(e) => setCfg({ ...cfg, glassSpec: e.target.value })}
              placeholder="e.g. 5-12-5 DGU, 6mm Toughened"
            />
          </div>

          <div className="vc-field">
            <label className="vc-label">Profile System</label>
            <select
              className="vc-select"
              value={cfg.system || ""}
              onChange={(e) => setCfg({ ...cfg, system: e.target.value })}
            >
              {systems.map((system) => <option key={system} value={system}>{system}</option>)}
            </select>
            <span style={{ fontSize: 10, color: "var(--vc-text-dim)", marginTop: 3 }}>
              System selection drives profile codes, stock lengths and deductions.
            </span>
          </div>

          <div style={{ borderTop: "1px solid var(--vc-border)", paddingTop: 8, display: "grid", gap: 8 }}>
            <div style={{ fontSize: 11, fontWeight: 700 }}>Customer & Project Binding</div>
            <div className="vc-field">
              <label className="vc-label">Customer name</label>
              <input className="vc-input" value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="Walk-in or selected customer" />
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <div className="vc-field">
                <label className="vc-label">Customer ID (optional)</label>
                <input className="vc-input" value={customerId} onChange={(e) => setCustomerId(e.target.value)} placeholder="UUID" />
              </div>
              <div className="vc-field">
                <label className="vc-label">Project name</label>
                <input className="vc-input" value={projectName} onChange={(e) => setProjectName(e.target.value)} placeholder="e.g. Villa - Site A" />
              </div>
            </div>
            <div className="vc-field">
              <label className="vc-label">Project ID (optional)</label>
              <input className="vc-input" value={projectId} onChange={(e) => setProjectId(e.target.value)} placeholder="Existing project UUID" />
            </div>
          </div>

          {/* Rate shortcuts from Master */}
          {rateOptions.length > 0 && (
            <div className="vc-field">
              <label className="vc-label">Quick Rate Card</label>
              <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                {rateOptions.map((o) => {
                  const active = cfg.ratePerSqft === o.price;
                  return (
                    <button
                      key={o.name}
                      type="button"
                      onClick={() => setCfg({ ...cfg, ratePerSqft: o.price })}
                      className={`vc-btn vc-btn-sm ${active ? "vc-btn-primary" : ""}`}
                      style={{ fontSize: 10.5, height: 22, padding: "0 6px" }}
                    >
                      {o.name}: ₹{o.price}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Rate & Qty */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <div className="vc-field">
              <label className="vc-label">Rate / sq.ft (₹)</label>
              <input
                type="number"
                className="vc-input vc-num"
                value={cfg.ratePerSqft || ""}
                onChange={(e) => {
                  const cleaned = sanitizeNumericInput(e.target.value, true);
                  setCfg({ ...cfg, ratePerSqft: parseFloat(cleaned || "0") });
                }}
              />
            </div>
            <div className="vc-field">
              <label className="vc-label">Quantity (Nos)</label>
              <input
                type="number"
                className="vc-input vc-num"
                value={qty}
                min={1}
                onChange={(e) => {
                  const cleaned = sanitizeNumericInput(e.target.value, false);
                  setQty(Math.max(1, parseInt(cleaned || "1", 10)));
                }}
              />
            </div>
          </div>

          {/* Insect Mesh Checkbox */}
          <div style={{ display: "flex", alignItems: "center", gap: 6, margin: "2px 0" }}>
            <input
              type="checkbox"
              id="builder-mesh"
              checked={!!cfg.hasMesh}
              onChange={(e) => setCfg({ ...cfg, hasMesh: e.target.checked })}
            />
            <label
              htmlFor="builder-mesh"
              style={{ fontSize: 12, cursor: "pointer", color: "var(--vc-text)" }}
            >
              Include SS / Fiber Insect Mesh
            </label>
          </div>

          {/* Workshop Offcuts */}
          <div className="vc-field">
            <label className="vc-label">Workshop Offcuts to Reuse (mm)</label>
            <input
              className="vc-input"
              value={offcuts}
              onChange={(e) => setOffcuts(e.target.value)}
              placeholder="e.g. 1200, 850, 650"
            />
          </div>

          {/* Warnings */}
          {bom.warnings.length > 0 && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                padding: "6px 9px",
                background: "var(--vc-yellow-dim, #fef9c3)",
                borderRadius: "var(--vc-radius)",
                color: "#854d0e",
                fontSize: 11,
              }}
            >
              <AlertTriangle size={13} style={{ flexShrink: 0 }} />
              <span>{bom.warnings.join(" • ")}</span>
            </div>
          )}

          {/* Action Buttons */}
          <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 4 }}>
            <button
              type="button"
              className="vc-btn vc-btn-primary"
              style={{ justifyContent: "center", height: 32, fontSize: 12 }}
              onClick={addToQuote}
            >
              <FileText size={13} /> Add to Quotation Draft
            </button>
            <button
              type="button"
              className="vc-btn"
              style={{ justifyContent: "center", height: 28, fontSize: 11.5 }}
              onClick={printSawSheet}
            >
              <Printer size={13} /> Print Saw Sheet + QR Labels
            </button>
          </div>

          <div style={{ fontSize: 11, color: "var(--vc-text-dim)", lineHeight: 1.4, marginTop: 2 }}>
            Deductions tuned for 60/70mm IS 17953 profile family. One object computes BOM, cutting schedule, and cost.
          </div>
        </div>
      </div>

      {/* RIGHT: Live 2D CAD Elevation & Pricing / BOM Panes */}
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        {/* Top Summary & CAD Card */}
        <div className="vc-card">
          <div className="vc-card-head">
            <span className="vc-card-title">
              <Compass size={13} /> {currentType.label} — {cfg.width.toLocaleString("en-IN")} × {cfg.height.toLocaleString("en-IN")} mm
            </span>
            <span className="vc-pill vc-pill-sent">
              {qty} nos • {formatSqft(bom.sqft * qty)} sq.ft
            </span>
          </div>

          <div style={{ padding: 14, display: "grid", gridTemplateColumns: "280px minmax(0, 1fr)", gap: 16, alignItems: "center" }}>
            {/* CAD Elevation Diagram Container */}
            <div
              style={{
                width: 280,
                minHeight: 220,
                background: "var(--vc-surface-2)",
                border: "1px solid var(--vc-border)",
                borderRadius: "var(--vc-radius)",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                padding: "8px 4px",
                boxSizing: "border-box",
                overflow: "hidden",
              }}
            >
              <WindowElevationSvg
                widthMm={cfg.width || 1000}
                heightMm={cfg.height || 1000}
                description={currentType.elevationDesc}
                targetWidth={260}
                targetHeight={Math.min(220, Math.max(160, Math.round(((cfg.height || 1000) / (cfg.width || 1000)) * 240)))}
                profileColorName={cfg.system || "White"}
              />
              <div style={{ fontSize: 10.5, color: "var(--vc-text-dim)", marginTop: 4 }}>
                {cfg.glassSpec || "5mm Standard"} {cfg.hasMesh ? "• With Insect Mesh" : ""}
              </div>
            </div>

            {/* Financial & Material Metrics */}
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {/* 3 Metric Cards */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
                <div style={{ background: "var(--vc-surface-2)", padding: "8px 10px", borderRadius: "var(--vc-radius)", border: "1px solid var(--vc-border)" }}>
                  <div style={{ fontSize: 11, color: "var(--vc-text-dim)" }}>Material Cost</div>
                  <div style={{ fontWeight: 700, fontSize: 13, marginTop: 2 }}>{formatMoney(bom.price.material * qty)}</div>
                </div>
                <div style={{ background: "var(--vc-surface-2)", padding: "8px 10px", borderRadius: "var(--vc-radius)", border: "1px solid var(--vc-border)" }}>
                  <div style={{ fontSize: 11, color: "var(--vc-text-dim)" }}>Hardware + Mesh</div>
                  <div style={{ fontWeight: 700, fontSize: 13, marginTop: 2 }}>{formatMoney(bom.price.hardware * qty)}</div>
                </div>
                <div style={{ background: "var(--vc-blue-dim, #eff6ff)", padding: "8px 10px", borderRadius: "var(--vc-radius)", border: "1px solid rgba(59,130,246,0.2)" }}>
                  <div style={{ fontSize: 11, color: "var(--vc-blue)" }}>Total Net Price</div>
                  <div style={{ fontWeight: 800, fontSize: 14, color: "var(--vc-blue)", marginTop: 2 }}>{formatMoney(bom.price.total * qty)}</div>
                </div>
              </div>

              {/* Cutting & Optimization Breakdown */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, padding: "8px 10px", background: "var(--vc-surface-2)", borderRadius: "var(--vc-radius)", border: "1px solid var(--vc-border)" }}>
                <div>
                  <div style={{ fontSize: 11, color: "var(--vc-text-dim)" }}>6m Stock Bars</div>
                  <div style={{ fontWeight: 700, fontSize: 12 }}>{opt.barsUsed} nos</div>
                </div>
                <div>
                  <div style={{ fontSize: 11, color: "var(--vc-text-dim)" }}>Cutting Waste</div>
                  <div style={{ fontWeight: 700, fontSize: 12, color: opt.wastePct > 18 ? "var(--vc-red)" : "var(--vc-green)" }}>
                    {opt.wastePct.toFixed(1)}% • {formatMoney(wasteRs)}
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: 11, color: "var(--vc-text-dim)" }}>Offcut Optimization</div>
                  <div style={{ fontWeight: 700, fontSize: 12, color: savedBars ? "var(--vc-green)" : "inherit" }}>
                    {savedBars} bars saved {savedBars ? `(₹${(savedBars * barCost).toLocaleString("en-IN")})` : ""}
                  </div>
                </div>
              </div>

              <div style={{ fontSize: 11.5, color: "var(--vc-text-dim)" }}>
                Stock cost ~ {formatMoney(barsCost)} @ ₹{barCost.toLocaleString("en-IN")}/bar • Optimizer: offcut-first Best-Fit-Decreasing (per-bar cuts auditable)
              </div>

              {/* Eva Retail Projects 20-step breakdown (read-only, tenant-editable rates) */}
              <div style={{ border: "1px solid var(--vc-border)", borderRadius: "var(--vc-radius)", overflow: "hidden" }}>
                <div style={{ background: "var(--vc-surface-2)", padding: "6px 10px", fontWeight: 700, fontSize: 11, display: "flex", justifyContent: "space-between" }}>
                  <span>Retail Projects Breakdown (20 steps)</span>
                  <span style={{ fontWeight: 400, color: "var(--vc-text-dim)" }}>Grand {formatMoney(retailPrice["Grand Total"])} • GST {formatMoney(retailPrice["GST"])}</span>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 0, fontSize: 11 }}>
                  {Object.entries(retailPrice).slice(0, 8).map(([k, v]) => (
                    <div key={k} style={{ display: "flex", justifyContent: "space-between", padding: "4px 10px", borderBottom: "1px solid var(--vc-border)", background: k.includes("Total") ? "var(--vc-surface-2)" : "transparent" }}>
                      <span style={{ color: "var(--vc-text-dim)" }}>{k}</span>
                      <span style={{ fontWeight: 600 }}>{formatMoney(v as number)}</span>
                    </div>
                  ))}
                </div>
                <div style={{ display: "flex", gap: 6, padding: "6px 10px", fontSize: 10.5, color: "var(--vc-text-dim)" }}>Basic {formatMoney(retailPrice["Basic Value"])} • Sub Total {formatMoney(retailPrice["Sub Total"])} • Total Project {formatMoney(retailPrice["Total Project Cost"])}</div>
              </div>

              {/* Margin Pill */}
              <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <span
                  className="vc-pill"
                  style={{
                    padding: "3px 8px",
                    background: marginGuard.includes("Loss") ? "var(--vc-red-dim)" : marginGuard.includes("Thin") ? "var(--vc-yellow-dim)" : "var(--vc-green-dim)",
                    color: marginGuard.includes("Loss") ? "var(--vc-red)" : marginGuard.includes("Thin") ? "#b45309" : "var(--vc-green)",
                  }}
                >
                  {marginGuard.includes("OK") ? <CheckCircle2 size={12} style={{ display: "inline", verticalAlign: "middle", marginRight: 3 }} /> : <AlertTriangle size={12} style={{ display: "inline", verticalAlign: "middle", marginRight: 3 }} />}
                  {marginGuard}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Details Tabs Card: BOM, Glass Schedule, Cutting List, Price Breakdown */}
        <div className="vc-card">
          <div className="vc-card-head" style={{ padding: "4px 8px" }}>
            <div style={{ display: "flex", gap: 4 }}>
              <button
                type="button"
                className={`vc-btn vc-btn-sm ${activeTab === "bom" ? "vc-btn-primary" : ""}`}
                onClick={() => setActiveTab("bom")}
              >
                <Layers size={12} /> Bill of Materials (×{qty})
              </button>
              <button
                type="button"
                className={`vc-btn vc-btn-sm ${activeTab === "glass" ? "vc-btn-primary" : ""}`}
                onClick={() => setActiveTab("glass")}
              >
                Glass Schedule ({bom.glass.length})
              </button>
              <button
                type="button"
                className={`vc-btn vc-btn-sm ${activeTab === "cuts" ? "vc-btn-primary" : ""}`}
                onClick={() => setActiveTab("cuts")}
              >
                <Scissors size={12} /> Cut List ({scaledCuts.length})
              </button>
              <button
                type="button"
                className={`vc-btn vc-btn-sm ${activeTab === "price" ? "vc-btn-primary" : ""}`}
                onClick={() => setActiveTab("price")}
              >
                <FileText size={12} /> Price Breakdown (20 steps)
              </button>
            </div>
            <span style={{ fontSize: 11, color: "var(--vc-text-dim)", marginLeft: "auto" }}>
              Total Area: {formatSqft(bom.sqft * qty)} sq.ft
            </span>
          </div>

          {/* TAB 1: BOM */}
          {activeTab === "bom" && (
            <div style={{ overflowX: "auto" }}>
              <table className="vc-table" style={{ width: "100%" }}>
                <thead>
                  <tr>
                    <th>Kind</th>
                    <th>Item Description</th>
                    <th>Profile Code</th>
                    <th>Stock Len</th>
                    <th className="vc-num">Cut Length</th>
                    <th className="vc-num">Qty (per unit)</th>
                    <th className="vc-num">Total Qty</th>
                    <th className="vc-num">Total Run</th>
                    <th className="vc-num">Unit Cost</th>
                    <th className="vc-num">Line Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {bom.lines.map((l, i) => {
                    const isProfile = l.kind === "profile";
                    const isReinforcement = l.kind === "reinforcement";
                    const isBead = l.kind === "bead";
                    const isGasket = l.kind === "gasket";
                    const isHardware = l.kind === "hardware";
                    const isMesh = l.kind === "mesh";
                    const unitQty = l.qty;
                    const totalQty = isProfile ? l.qty * qty : l.qty;
                    const totalRun = isProfile || isReinforcement ? (l.lengthMm * l.qty * (isProfile ? qty : 1)) : 0;
                    const unitCost = l.unitCost ?? 0;
                    const lineCost = unitCost * totalQty * (isProfile || isReinforcement ? (l.lengthMm / 1000) : 1);
                    const kindColors: Record<string, string> = {
                      profile: "var(--vc-blue)",
                      reinforcement: "var(--vc-orange, #f97316)",
                      bead: "var(--vc-green)",
                      gasket: "var(--vc-teal, #14b8a6)",
                      hardware: "var(--vc-purple, #a855f7)",
                      mesh: "var(--vc-pink, #ec4899)",
                    };
                    return (
                      <tr key={i}>
                        <td>
                          <span className="vc-pill" style={{ fontSize: 9, padding: "1px 6px", background: kindColors[l.kind] + "20", color: kindColors[l.kind] }}>
                            {l.kind.toUpperCase()}
                          </span>
                        </td>
                        <td style={{ fontWeight: 500 }}>{l.label}</td>
                        <td>
                          <span className="vc-pill" style={{ fontSize: 10, padding: "0 6px" }}>
                            {l.profileId}
                          </span>
                          {l.stockMm && <span style={{ fontSize: 10, color: "var(--vc-text-dim)", marginLeft: 4 }}>{l.stockMm / 1000}m</span>}
                        </td>
                        <td className="vc-num">{isProfile || isReinforcement ? `${(l.stockMm || 0).toLocaleString("en-IN")} mm` : "—"}</td>
                        <td className="vc-num">{isProfile || isReinforcement ? `${l.lengthMm.toLocaleString("en-IN")} mm` : "—"}</td>
                        <td className="vc-num">{unitQty}</td>
                        <td className="vc-num" style={{ fontWeight: 600 }}>{totalQty}</td>
                        <td className="vc-num">
                          {isProfile || isReinforcement
                            ? `${(totalRun / 1000).toFixed(2)} m (${totalRun.toLocaleString("en-IN")} mm)`
                            : isHardware || isMesh
                            ? `${totalQty} set`
                            : "—"}
                        </td>
                        <td className="vc-num">{unitCost > 0 ? formatMoney(unitCost) : "—"}</td>
                        <td className="vc-num">{lineCost > 0 ? formatMoney(lineCost) : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* TAB 2: Glass Schedule */}
          {activeTab === "glass" && (
            <div style={{ overflowX: "auto" }}>
              <table className="vc-table" style={{ width: "100%" }}>
                <thead>
                  <tr>
                    <th>Glass Specification</th>
                    <th className="vc-num">Width (mm)</th>
                    <th className="vc-num">Height (mm)</th>
                    <th className="vc-num">Pieces per Window</th>
                    <th className="vc-num">Total Pieces (×{qty})</th>
                    <th className="vc-num">Total Area (sq.ft)</th>
                  </tr>
                </thead>
                <tbody>
                  {bom.glass.map((g, i) => {
                    const pcs = g.qty * qty;
                    const sqftEach = (g.w / 304.8) * (g.h / 304.8);
                    const totalSqft = sqftEach * pcs;
                    return (
                      <tr key={i}>
                        <td style={{ fontWeight: 600 }}>{g.spec || cfg.glassSpec || "5mm Clear"}</td>
                        <td className="vc-num">{g.w.toLocaleString("en-IN")} mm</td>
                        <td className="vc-num">{g.h.toLocaleString("en-IN")} mm</td>
                        <td className="vc-num">{g.qty}</td>
                        <td className="vc-num" style={{ fontWeight: 700 }}>{pcs}</td>
                        <td className="vc-num" style={{ fontWeight: 700 }}>{formatSqft(totalSqft)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* TAB 3: Cutting List — Eva-grade per-bar layout */}
          {activeTab === "cuts" && (
            <div style={{ overflowX: "auto" }}>
              <div style={{ padding: "8px 10px", fontSize: 11, color: "var(--vc-text-dim)", borderBottom: "1px solid var(--vc-border)" }}>
                Bars Used: <strong>{opt.barsUsed}</strong> • Waste: <strong>{opt.wastePct.toFixed(1)}%</strong> • Offcuts Reused: <strong>{opt.offcutReuse}</strong> • Kerf: 3mm • Tolerance: 10mm
              </div>
              {opt.bars.map((bar, barIdx) => (
                <div key={barIdx} style={{ borderBottom: "1px solid var(--vc-border)", padding: "8px 10px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6, fontSize: 11 }}>
                    <strong>{bar.profileId}</strong>
                    <span>Bar {barIdx + 1} • Stock {bar.stockMm}mm • Offcut {bar.offcut}mm ({bar.wastePct.toFixed(1)}%)</span>
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {bar.cuts.length > 0 ? (
                      bar.cuts.map((cut, ci) => (
                        <span key={ci} style={{ background: "var(--vc-surface-2)", padding: "2px 8px", borderRadius: "var(--vc-radius)", fontSize: 10, fontFamily: "monospace" }}>
                          {cut.lengthMm}mm × {cut.qty}
                        </span>
                      ))
                    ) : (
                      <span style={{ color: "var(--vc-text-dim)", fontSize: 11 }}>No cuts on this bar</span>
                    )}
                  </div>
                </div>
              ))}
              {opt.bars.length === 0 && (
                <div style={{ padding: "20px", textAlign: "center", color: "var(--vc-text-dim)" }}>
                  No cutting data — enter window dimensions
                </div>
              )}
            </div>
          )}

          {/* TAB 4: Price Breakdown (Eva 20-step) */}
          {activeTab === "price" && (
            <div style={{ overflowX: "auto" }}>
              <table className="vc-table" style={{ width: "100%" }}>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Cost Head</th>
                    <th className="vc-num">Amount (₹)</th>
                    <th className="vc-num">Per Sq.Ft</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(retailPrice).map(([k, v], idx) => (
                    <tr key={k} style={{ background: k.includes("Total") || k.includes("Grand") ? "var(--vc-surface-2)" : "transparent" }}>
                      <td className="vc-num" style={{ fontSize: 10 }}>{idx + 1}</td>
                      <td style={{ fontWeight: 500, fontSize: 11 }}>{k}</td>
                      <td className="vc-num" style={{ fontWeight: 600 }}>{formatMoney(v as number)}</td>
                      <td className="vc-num" style={{ fontSize: 10, color: "var(--vc-text-dim)" }}>
                        {bom.sqft > 0 ? formatMoney((v as number) / (bom.sqft * qty)) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
