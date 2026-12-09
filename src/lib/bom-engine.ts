/**
 * bom-engine.ts — UPVC BOM + cutting + pricing for console Builder.
 *
 * Pure TS, no deps. Single source for Window JSON -> BOM -> price.
 * Inspired by Open Frame Studio deductions & OCA formula BOMs, but
 * all code is original closed-source. No GPL copy-paste.
 *
 * Window JSON -> geometry rules -> profile deductions -> BOM
 *                                          -> cut lengths -> cost -> quote
 *
 * 07-09-2026: Major upgrade for Eva gap closure
 * - Replaced hard-coded F60/S60/M60 with PROMINANCE catalog codes
 * - Data-driven reinforcement per profile (RI-33x36 for sash, RI-14.5x30.5 for frame)
 * - Hardware mapped by tier and window type with actual costs
 * - Bead/gasket emitted as separate BOM lines with proper quantities
 * - Optimizer returns per-bar cuts with kerf/tolerance (10mm optional)
 */

import { getReinforcementForProfile, getBeadForProfile, getHardwareByTier, getMeshEntry, getProfileByCode } from "./profile-catalog";

export type WindowType =
  | "fixed"
  | "casement_single"
  | "casement_double"
  | "casement_fixed_combo"
  | "sliding_2track_2panel"
  | "sliding_2track_3panel"
  | "sliding_3track"
  | "french"
  | "ventilator"
  | "tilt_turn";

export interface BomPricing {
  profileRatePerMm?: number;
  riRatePerMm?: number;
  glassRatePerSqm?: number;
  profileWastagePct?: number;
  riWastagePct?: number;
  glassWastagePct?: number;
  fabricationPerSqft?: number;
  installationPerSqft?: number;
  profitPct?: number;
  transportation?: number;
  loading?: number;
  gstPct?: number;
}

export interface WindowConfig {
  type: WindowType;
  width: number; // mm
  height: number; // mm
  system?: string; // e.g. "PROMINANCE INVENTA SLIDING SERIES"
  frameProfile?: string;
  sashProfile?: string;
  mullionProfile?: string;
  colour?: string;
  glassSpec?: string; // e.g. "5-12-5"
  hasMesh?: boolean;
  meshType?: string;
  hardwareTier?: "basic" | "standard" | "premium";
  ratePerSqft?: number; // Rs per sft for quick price
  projectName?: string;
  customerId?: string;
  projectId?: string;
  pricing?: BomPricing;
}

export interface BomLine {
  label: string; // e.g. "Frame 60mm"
  profileId: string; // catalog code e.g. "PS62-UF-02"
  lengthMm: number;
  qty: number;
  kind: "profile" | "reinforcement" | "glass" | "bead" | "gasket" | "hardware" | "mesh";
  unit?: string;
  stockMm?: number; // stock bar length from catalog
  system?: string; // profile system name
  unitCost?: number; // for hardware/mesh
  angle?: "45°" | "90°";
}

export interface BomResult {
  lines: BomLine[];
  totalProfileMm: number; // sum length*qty for profiles (excl reinforcement)
  totalReinforcementMm: number; // sum length*qty for reinforcement
  cuts: Array<{ profileId: string; lengthMm: number; qty: number; stockMm: number; angle?: "45°" | "90°"; label?: string }>;
  glass: Array<{ w: number; h: number; qty: number; spec: string; label?: string; edgeAllowanceMm?: number }>;
  sqft: number;
  price: { material: number; perSqft: number; hardware: number; total: number };
  warnings: string[];
  // Eva-grade price breakdown
  priceBreakdown?: {
    profileCost: number;
    profileWastage: number;
    riCost: number;
    riWastage: number;
    hardwareCost: number;
    glassCost: number;
    glassWastage: number;
    totalRawMaterial: number;
    fabricationLabour: number;
    installationLabour: number;
    subTotalInclLabour: number;
    profit: number;
    basicValue: number;
    discount: number;
    subTotal: number;
    transportation: number;
    loading: number;
    totalProjectCost: number;
    gst: number;
    grandTotal: number;
  };
}

/** Indian UPVC: 6m stock bar is universal. */
export const STOCK_BAR_MM = 6000;

/** Deduction constants tuned for 60mm system (IS 17953 profile family). Keep as vars so tuning is one-place. */
const D = {
  frameBite: 30, // frame rebate overlap per side
  sashOverlap: 8,
  mullionBite: 30,
  weldLoss: 3, // per cut, 45° mitre loss
  gasketPerM: 1,
  reinforcementEndClearance: 10,
};

function mmToSqft(w: number, h: number): number {
  return (w / 304.8) * (h / 304.8);
}

export function validateWindow(c: WindowConfig): string[] {
  const e: string[] = [];
  if (!c.width || c.width < 300 || c.width > 6000) e.push("Width must be 300-6000 mm");
  if (!c.height || c.height < 300 || c.height > 3000) e.push("Height must be 300-3000 mm");
  if (c.width && c.height && c.width < c.height && c.type.includes("sliding")) e.push("Sliding: width usually > height");
  return e;
}

/** Profile code mapping by window type and system */
export function getProfileCodesForType(type: WindowType, system?: string): {
  frame: string;
  sash: string;
  mullion: string;
  interlock?: string;
  guideRail?: string;
  bead: string;
  frameStock: number;
  sashStock: number;
  mullionStock: number;
  system: string;
} {
  const selected = (system || "").toLowerCase();
  const isSliding = type.startsWith("sliding") || selected.includes("sliding") || selected.includes("3t");
  const isFrench = type === "french" || selected.includes("door");
  const isVentilator = type === "ventilator" || type === "tilt_turn" || selected.includes("ventilator");

  // Default to PROMINANCE INVENTA series
  const slidingSystem = "PROMINANCE INVENTA SLIDING SERIES";
  const casementSystem = "PROMINANCE INVENTA CASEMENT SERIES";
  const doorSystem = "PROMINANCE INVENTA DOOR SERIES";
  const ventilatorSystem = "PROMINANCE INVENTA VENTILATOR SERIES";

  if (isSliding) {
    return {
      frame: "PS62-UF-02",
      sash: "PS62-US-03",
      mullion: "PS62-UO-05",
      interlock: "PS62-UO-05",
      guideRail: "PAM116",
      bead: "PA62-UB-03",
      frameStock: 5800,
      sashStock: 5800,
      mullionStock: 6000,
      system: selected.includes("sliding") ? system! : slidingSystem,
    };
  }

  if (isFrench) {
    return {
      frame: "PF70-FR-01",
      sash: "PS70-SH-01",
      mullion: "PM70-ML-01",
      bead: "PB50-BD-01",
      frameStock: 6000,
      sashStock: 5800,
      mullionStock: 6000,
      system: selected.includes("door") ? system! : doorSystem,
    };
  }

  if (isVentilator) {
    return {
      frame: "PF60-VT-01",
      sash: "PS60-VT-01",
      mullion: "PM60-ML-01",
      bead: "PB50-BD-01",
      frameStock: 6000,
      sashStock: 5800,
      mullionStock: 6000,
      system: selected.includes("ventilator") ? system! : ventilatorSystem,
    };
  }

  // Casement / Fixed
  return {
    frame: "PF60-FR-01",
    sash: "PS60-SH-01",
    mullion: "PM60-ML-01",
    bead: "PB50-BD-01",
    frameStock: 6000,
    sashStock: 5800,
    mullionStock: 6000,
    system: selected.includes("casement") || selected.includes("60mm") ? system || casementSystem : casementSystem,
  };
}

function getProfileLabel(code: string): string {
  const labels: Record<string, string> = {
    "PS62-UF-02": "112MM 3 Track Sliding Frame",
    "PS62-US-03": "62MM Sliding Sash 24MM DGU",
    "PS62-UO-05": "SL Interlock Profile",
    "PAM116": "Aluminium Guide Rail",
    "PA62-UB-03": "62MM Sliding Glass Bead 24MM DGU",
    "PC50-UB-01": "50MM Casement Glass Bead",
    "PF60-FR-01": "60MM Casement/Fixed Frame",
    "PS60-SH-01": "60MM Casement Sash",
    "PM60-ML-01": "60MM Mullion/Transom",
    "PB50-BD-01": "50MM Casement Glazing Bead",
    "PF70-FR-01": "70MM French Door Frame",
    "PS70-SH-01": "70MM French Door Sash",
    "PM70-ML-01": "70MM Door Mullion",
    "PF60-VT-01": "60MM Ventilator Frame",
    "PS60-VT-01": "60MM Ventilator Sash/Louver",
    "RI-33x36-1.2": "RI 33x36 Sash Reinforcement",
    "RI-14.5x30.5-1.2": "RI 14.5x30.5 Frame Reinforcement",
  };
  return labels[code] || code;
}

export function buildBom(c: WindowConfig): BomResult {
  const warnings = validateWindow(c);
  const W = Math.round(c.width);
  const H = Math.round(c.height);
  const rate = c.ratePerSqft ?? 520;
  const lines: BomLine[] = [];
  const cuts: BomResult["cuts"] = [];
  const glass: BomResult["glass"] = [];
  const spec = c.glassSpec || "5mm";

  const baseCodes = getProfileCodesForType(c.type, c.system);
  const stockFor = (code: string, fallback: number) => getProfileByCode(code)?.stockMm || fallback;
  const codes = {
    ...baseCodes,
    frame: c.frameProfile || baseCodes.frame,
    sash: c.sashProfile || baseCodes.sash,
    mullion: c.mullionProfile || baseCodes.mullion,
    frameStock: stockFor(c.frameProfile || baseCodes.frame, baseCodes.frameStock),
    sashStock: stockFor(c.sashProfile || baseCodes.sash, baseCodes.sashStock),
    mullionStock: stockFor(c.mullionProfile || baseCodes.mullion, baseCodes.mullionStock),
  };
  const hardwareTier = c.hardwareTier ?? "standard";

  function push(profileId: string, label: string, len: number, qty: number, kind: BomLine["kind"] = "profile", extra?: Partial<BomLine>) {
    if (len <= 0 || qty <= 0) return;
    const stockMm = extra?.stockMm ?? (kind === "profile" ? 6000 : 1);
    const line: BomLine = { profileId, label, lengthMm: len, qty, kind, unit: kind === "profile" ? "mm" : kind === "reinforcement" ? "mm" : "set", stockMm, system: extra?.system, ...extra };
    lines.push(line);
    if (kind === "profile" || kind === "reinforcement") cuts.push({ profileId, lengthMm: len, qty, stockMm, angle: extra?.angle, label: extra?.label || label });
  }

  // --- Frame (2W + 2H) ---
  push(codes.frame, getProfileLabel(codes.frame), W, 2, "profile", { stockMm: codes.frameStock, system: codes.system, angle: "45°", label: "Frame width" });
  push(codes.frame, getProfileLabel(codes.frame), H, 2, "profile", { stockMm: codes.frameStock, system: codes.system, angle: "45°", label: "Frame height" });

  let sashW = 0;
  let sashH = 0;
  let sashQty = 0;
  let glassW = 0;
  let glassH = 0;
  let glassQty = 0;
  let hasInterlock = false;
  let hasGuideRail = false;

  // --- Type-specific geometry ---
  switch (c.type) {
    case "fixed": {
      // Fixed: no sash, glass sits in frame rebate
      glassW = W - 2 * D.frameBite;
      glassH = H - 2 * D.frameBite;
      glassQty = 1;
      sashW = 0;
      sashH = 0;
      sashQty = 0;
      break;
    }

    case "casement_single": {
      sashW = W - 2 * D.frameBite + D.sashOverlap;
      sashH = H - 2 * D.frameBite + D.sashOverlap;
      sashQty = 1;
      glassW = sashW - 40;
      glassH = sashH - 40;
      glassQty = 1;
      break;
    }

    case "casement_double": {
      // Vertical mullion
      push(codes.mullion, getProfileLabel(codes.mullion), H - 2 * D.frameBite, 1, "profile", { stockMm: codes.mullionStock, system: codes.system, angle: "90°", label: "Vertical mullion" });
      const sw = (W - 2 * D.frameBite - 30) / 2 + D.sashOverlap;
      const sh = H - 2 * D.frameBite + D.sashOverlap;
      sashW = Math.round(sw);
      sashH = Math.round(sh);
      sashQty = 2;
      glassW = sashW - 40;
      glassH = sashH - 40;
      glassQty = 2;
      break;
    }

    case "casement_fixed_combo": {
      // Vertical mullion
      push(codes.mullion, getProfileLabel(codes.mullion), H - 2 * D.frameBite, 1, "profile", { stockMm: codes.mullionStock, system: codes.system, angle: "90°", label: "Vertical mullion" });
      // Assume left fixed (45%), right casement
      const fixedW = Math.round(W * 0.45);
      glass.push({ w: fixedW - 2 * D.frameBite, h: H - 2 * D.frameBite, qty: 1, spec, label: "Fixed pane", edgeAllowanceMm: 5 });
      const casementW = W - fixedW - D.mullionBite;
      sashW = casementW + D.sashOverlap;
      sashH = H - 2 * D.frameBite + D.sashOverlap;
      sashQty = 1;
      glassW = Math.round(sashW) - 40;
      glassH = Math.round(sashH) - 40;
      glassQty = 1;
      break;
    }

    case "sliding_2track_2panel": {
      hasInterlock = true;
      hasGuideRail = true;
      const interlock = 34;
      sashW = Math.round((W + interlock) / 2);
      sashH = H - 60;
      sashQty = 2;
      glassW = sashW - 80;
      glassH = sashH - 60;
      glassQty = 2;
      break;
    }

    case "sliding_2track_3panel":
    case "sliding_3track": {
      hasInterlock = true;
      hasGuideRail = true;
      const n = c.type === "sliding_3track" ? 3 : 3;
      sashW = Math.round((W + 68) / n);
      sashH = H - 60;
      sashQty = n;
      glassW = sashW - 80;
      glassH = sashH - 60;
      glassQty = n;
      break;
    }

    case "french": {
      push(codes.mullion, getProfileLabel(codes.mullion), H - 40, 1, "profile", { stockMm: codes.mullionStock, system: codes.system, angle: "90°", label: "Door mullion" });
      sashW = Math.round((W - 60) / 2);
      sashH = H - 40;
      sashQty = 2;
      glassW = sashW - 40;
      glassH = sashH - 40;
      glassQty = 2;
      break;
    }

    case "ventilator":
    case "tilt_turn":
    default: {
      sashW = W - 60;
      sashH = H - 60;
      sashQty = 1;
      glassW = Math.round(sashW) - 40;
      glassH = Math.round(sashH) - 40;
      glassQty = 1;
      break;
    }
  }

  // --- Sash profiles ---
  if (sashQty > 0 && sashW > 0 && sashH > 0) {
    push(codes.sash, getProfileLabel(codes.sash), sashW, sashQty * 2, "profile", { stockMm: codes.sashStock, system: codes.system, angle: "45°", label: "Sash width" });
    push(codes.sash, getProfileLabel(codes.sash), sashH, sashQty * 2, "profile", { stockMm: codes.sashStock, system: codes.system, angle: "45°", label: "Sash height" });
  }

  // --- Interlock (sliding only) ---
  if (hasInterlock && codes.interlock) {
    push(codes.interlock, getProfileLabel(codes.interlock), sashH, sashQty, "profile", { stockMm: codes.mullionStock, system: codes.system, angle: "90°", label: "Interlock" });
  }

  // --- Guide rail (sliding only) ---
  if (hasGuideRail && codes.guideRail) {
    push(codes.guideRail, getProfileLabel(codes.guideRail), W, 2, "profile", { stockMm: 3000, system: codes.system, angle: "90°", label: "Guide rail" });
  }

  // --- Glass ---
  if (glassQty > 0 && glassW > 0 && glassH > 0) {
    glass.push({ w: glassW, h: glassH, qty: glassQty, spec, label: "Glass pane", edgeAllowanceMm: 5 });
  }

  // --- Bead (glazing bead) ---
  const beadCode = codes.bead;
  if (beadCode && glassQty > 0) {
    // Bead runs around glass perimeter: 2*(w+h) per pane
    const beadLenPerPane = 2 * (glassW + glassH);
    push(beadCode, getProfileLabel(beadCode), Math.round(beadLenPerPane), glassQty, "bead", { stockMm: 5800, system: codes.system });
  }

  // --- Reinforcement (data-driven, one traceable cut per profile piece) ---
  // Eva's BOQ needs the actual pieces sent to the saw, not a 0.95 * aggregate
  // approximation. Keep each profile cut's identity and remove a small,
  // explicit end clearance so the result remains auditable.
  const profileLines = lines.filter(l => l.kind === "profile");
  for (const pl of profileLines) {
    const riEntry = getReinforcementForProfile(pl.profileId);
    if (!riEntry) continue;
    for (let piece = 0; piece < pl.qty; piece++) {
      const riLength = Math.max(0, Math.round(pl.lengthMm - D.reinforcementEndClearance));
      push(riEntry.code, `${riEntry.name} · ${pl.label}`, riLength, 1, "reinforcement", {
        stockMm: riEntry.stockMm,
        unitCost: 120,
        angle: "90°",
        label: `RI for ${pl.label}`,
      });
    }
  }

  // --- Gasket (EPDM) - perimeter based ---
  const perimeterMm = 2 * (W + H);
  const gasketLen = Math.round(perimeterMm * 1.1); // 10% extra for corners/weld
  push("EPDM-GSK", "EPDM Gasket", gasketLen, 1, "gasket", { unitCost: 45 });

  // --- Woolpile (for sliding) ---
  if (c.type.startsWith("sliding")) {
    const woolpileLen = Math.round(sashH * sashQty * 2); // vertical woolpile on interlock/sash
    push("WOOLPILE", "Woolpile", woolpileLen, 1, "gasket", { unitCost: 35 });
  }

  // --- Hardware (data-driven by tier and type) ---
  const hwEntries = getHardwareByTier(hardwareTier, c.type);
  for (const hw of hwEntries) {
    const parts = c.type.startsWith("sliding")
      ? [{ suffix: "ROLLER", label: "Sliding rollers", qty: 2, share: 0.42 }, { suffix: "HANDLE", label: "Sliding handle", qty: 1, share: 0.23 }, { suffix: "LOCK", label: "Sliding lock", qty: 1, share: 0.35 }]
      : c.type === "french"
        ? [{ suffix: "HANDLE", label: "French door handles", qty: 2, share: 0.35 }, { suffix: "HINGE", label: "French door hinges", qty: 4, share: 0.25 }, { suffix: "ESPAG", label: "French door espagnolette", qty: 2, share: 0.4 }]
        : [{ suffix: "HANDLE", label: "Handle", qty: hw.qtyPerWindow ?? 1, share: 0.35 }, { suffix: "HINGE", label: "Hinges", qty: 2, share: 0.25 }, { suffix: "ESPAG", label: "Espagnolette / friction stay", qty: 1, share: 0.4 }];
    for (const part of parts) {
      push(`${hw.code}-${part.suffix}`, `${part.label} (${hardwareTier})`, 1, part.qty, "hardware", { unitCost: (hw.unitCost || 0) * part.share });
    }
  }

  // --- Mesh (separate line) ---
  if (c.hasMesh) {
    const meshEntry = getMeshEntry(c.meshType);
    if (meshEntry) {
      push(meshEntry.code, meshEntry.name, 1, meshEntry.qtyPerWindow ?? 1, "mesh", { unitCost: meshEntry.unitCost });
    }
  }

  // --- Totals ---
  const totalProfileMm = profileLines.reduce((s, l) => s + l.lengthMm * l.qty, 0);
  const totalReinforcementMm = lines.filter(l => l.kind === "reinforcement").reduce((s, l) => s + l.lengthMm * l.qty, 0);
  const sqft = mmToSqft(W, H);

  // Hardware cost from catalog
  const hardwareCost = lines
    .filter(l => l.kind === "hardware" || l.kind === "mesh")
    .reduce((s, l) => s + (l.unitCost ?? 0) * l.qty, 0);

  // Material cost: profile + reinforcement + bead + gasket + glass (approximate)
  // Profile cost: totalProfileMm * rate per mm (derived from ratePerSqft)
  // For now, use the existing sqft * rate for material, but break down for Eva structure
  const pricing = c.pricing || {};
  const profileCost = totalProfileMm * (pricing.profileRatePerMm ?? 0.85);
  const riCost = totalReinforcementMm * (pricing.riRatePerMm ?? 0.45);
  const glassAreaSqm = glass.reduce((s, g) => s + (g.w * g.h / 1e6) * g.qty, 0);
  const glassCost = glassAreaSqm * (pricing.glassRatePerSqm ?? 850);
  const beadGasketCost = lines.filter(l => l.kind === "bead" || l.kind === "gasket").reduce((s, l) => s + (l.unitCost ?? 0) * (l.lengthMm / 1000) * l.qty, 0);

  const profileWastage = pricing.profileWastagePct ?? 0.9;
  const riWastage = pricing.riWastagePct ?? 5;
  const glassWastage = pricing.glassWastagePct ?? 5;
  const totalRawMaterial = profileCost + profileCost * (profileWastage / 100) + riCost + riCost * (riWastage / 100) + hardwareCost + glassCost + glassCost * (glassWastage / 100) + beadGasketCost;
  const fabricationLabour = sqft * (pricing.fabricationPerSqft ?? 70);
  const installationLabour = sqft * (pricing.installationPerSqft ?? 50);
  const subTotalInclLabour = totalRawMaterial + fabricationLabour + installationLabour;
  const profit = subTotalInclLabour * ((pricing.profitPct ?? 60) / 100);
  const basicValue = subTotalInclLabour + profit;
  const discount = 0;
  const subTotal = basicValue + discount;
  const transportation = pricing.transportation ?? 1000;
  const loading = pricing.loading ?? 1000;
  const totalProjectCost = subTotal + transportation + loading;
  const gst = totalProjectCost * ((pricing.gstPct ?? 18) / 100);
  const grandTotal = totalProjectCost + gst;

  const material = sqft * rate; // legacy simple calculation
  const total = material + hardwareCost;

  return {
    lines,
    totalProfileMm,
    totalReinforcementMm,
    cuts,
    glass,
    sqft,
    price: { material, perSqft: rate, hardware: hardwareCost, total },
    warnings,
    priceBreakdown: {
      profileCost,
      profileWastage: profileCost * (profileWastage / 100),
      riCost,
      riWastage: riCost * (riWastage / 100),
      hardwareCost,
      glassCost,
      glassWastage: glassCost * (glassWastage / 100),
      totalRawMaterial,
      fabricationLabour,
      installationLabour,
      subTotalInclLabour,
      profit,
      basicValue,
      discount,
      subTotal,
      transportation,
      loading,
      totalProjectCost,
      gst,
      grandTotal,
    },
  };
}

/** Cutting: offcut-first Best-Fit-Decreasing with traceable per-bar cuts. Pure function, no DB.
 * Returns exact bar layouts so the saw sheet is auditable.
 * Each piece is lengthMm + weldLoss (3mm) for packing, but display stores original lengthMm.
 * Supports kerf (cut width) and tolerance (10mm default) per profile.
 */
export function optimizeCuts(
  cuts: Array<{ profileId: string; lengthMm: number; qty: number; stockMm?: number }>,
  defaultStockLen: number = STOCK_BAR_MM,
  offcuts: Array<{ id?: string; profileId: string; lengthMm: number }> = [],
  kerf: number = 3, // saw blade kerf in mm
  tolerance: number = 10 // cutting tolerance in mm
): {
  bars: Array<{
    profileId: string;
    cuts: Array<{ lengthMm: number; qty: number }>;
    offcut: number;
    wastePct: number;
    stockMm: number;
    kerf: number;
    tolerance: number;
    offcutId?: string;
  }>;
  barsUsed: number;
  wastePct: number;
  offcutReuse: number;
  consumedOffcutIds: string[];
} {
  // Group cuts by profileId
  const cutsByProfile = new Map<string, Array<{ lengthMm: number; qty: number; stockMm: number }>>();
  for (const c of cuts) {
    const key = c.profileId;
    const stock = c.stockMm || defaultStockLen;
    if (!cutsByProfile.has(key)) cutsByProfile.set(key, []);
    cutsByProfile.get(key)!.push({ lengthMm: c.lengthMm, qty: c.qty, stockMm: stock });
  }

  // Group offcuts by profileId
  const offcutsByProfile = new Map<string, Array<{ id?: string; lengthMm: number }>>();
  for (const o of offcuts) {
    if (!offcutsByProfile.has(o.profileId)) offcutsByProfile.set(o.profileId, []);
    offcutsByProfile.get(o.profileId)!.push({ id: o.id, lengthMm: o.lengthMm });
    if (o.profileId === "ANY") {
      // Legacy manual entries without a code may be reused, but only after
      // the exact-profile inventory has been considered.
      if (!offcutsByProfile.has("__ANY__")) offcutsByProfile.set("__ANY__", []);
      offcutsByProfile.get("__ANY__")!.push({ id: o.id, lengthMm: o.lengthMm });
    }
  }

  let totalBarsUsed = 0;
  let totalOffcutReuse = 0;
  let totalWasteMm = 0;
  let totalStockMm = 0;
  const consumedOffcutIds = new Set<string>();
  const allBars: Array<{
    profileId: string;
    cuts: Array<{ lengthMm: number; qty: number }>;
    offcut: number;
    wastePct: number;
    stockMm: number;
    kerf: number;
    tolerance: number;
    offcutId?: string;
  }> = [];

  for (const [profileId, profileCuts] of cutsByProfile) {
    const stockLen = profileCuts[0]?.stockMm || defaultStockLen;
    const profileOffcuts = [...(offcutsByProfile.get(profileId) || []), ...(offcutsByProfile.get("__ANY__") || [])];
    const usableStockMm = Math.max(0, stockLen - Math.max(0, tolerance));

    // Expand pieces with weld loss
    type Piece = { len: number; lenWithLoss: number };
    const pieces: Piece[] = [];
    for (const c of profileCuts) {
      for (let i = 0; i < c.qty; i++) {
        pieces.push({ len: c.lengthMm, lenWithLoss: c.lengthMm + D.weldLoss });
      }
    }
    pieces.sort((a, b) => b.lenWithLoss - a.lenWithLoss);

    // Seed with offcuts as initial bars
    const minPieceLen = Math.min(...pieces.map(p => p.lenWithLoss), 9999);
    const seededBars = profileOffcuts.filter(o => o.lengthMm >= minPieceLen);
    const barRemaining: number[] = seededBars.map(o => o.lengthMm);
    const barCuts: Array<Array<{ lengthMm: number; qty: number }>> = seededBars.map(() => []);

    let offcutReuse = 0;
    for (const p of pieces) {
      let bestIdx = -1;
      let bestRem = Infinity;
      for (let i = 0; i < barRemaining.length; i++) {
        // Account for kerf on each cut except the first on a new bar
        const requiredSpace = p.lenWithLoss + (barCuts[i].length > 0 ? kerf : 0);
        if (barRemaining[i] >= requiredSpace && barRemaining[i] - requiredSpace < bestRem) {
          bestRem = barRemaining[i] - requiredSpace;
          bestIdx = i;
        }
      }
      if (bestIdx >= 0) {
        if (bestIdx < seededBars.length) offcutReuse++;
        const requiredSpace = p.lenWithLoss + (barCuts[bestIdx].length > 0 ? kerf : 0);
        barRemaining[bestIdx] -= requiredSpace;
        // Find existing cut or add new
        const existingCut = barCuts[bestIdx].find(c => c.lengthMm === p.len);
        if (existingCut) {
          existingCut.qty += 1;
        } else {
          barCuts[bestIdx].push({ lengthMm: p.len, qty: 1 });
        }
      } else {
        // Tolerance is a real unusable allowance on every newly opened stock
        // bar. Kerf is charged only between adjacent cuts, never once per
        // bar multiplied by the number of pieces in the whole job.
        barRemaining.push(usableStockMm - p.lenWithLoss);
        barCuts.push([{ lengthMm: p.len, qty: 1 }]);
      }
    }

    // Ignore seeded offcuts that received zero cuts so unused inventory isn't
    // counted as consumed stock or waste.
    let usedSeededCount = 0;
    let usedNewCount = 0;
    for (let i = 0; i < barRemaining.length; i++) {
      if ((barCuts[i] || []).length === 0) continue;
      if (i < seededBars.length) {
        usedSeededCount++;
        const seeded = seededBars[i];
        if (seeded.id) consumedOffcutIds.add(seeded.id);
        totalStockMm += seeded.lengthMm;
        totalWasteMm += Math.max(0, barRemaining[i] || 0);
      } else {
        usedNewCount++;
        totalStockMm += stockLen;
        totalWasteMm += Math.max(0, barRemaining[i] || 0) + Math.max(0, tolerance);
      }
      allBars.push({
        profileId,
        cuts: barCuts[i],
        offcut: barRemaining[i],
        wastePct: barRemaining[i] >= 0 ? (barRemaining[i] / stockLen) * 100 : 0,
        stockMm: stockLen,
        kerf,
        tolerance,
        ...(i < seededBars.length && seededBars[i].id ? { offcutId: seededBars[i].id } : {}),
      });
    }
    totalBarsUsed += usedSeededCount + usedNewCount;
    totalOffcutReuse += offcutReuse;
  }

  const wastePct = totalStockMm ? (totalWasteMm / totalStockMm) * 100 : 0;

  return {
    bars: allBars,
    barsUsed: totalBarsUsed,
    wastePct,
    offcutReuse: totalOffcutReuse,
    consumedOffcutIds: Array.from(consumedOffcutIds),
  };
}
