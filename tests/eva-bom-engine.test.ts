import { describe, expect, it } from "vitest";
import { buildBom, optimizeCuts, getProfileCodesForType } from "../src/lib/bom-engine";

describe("Eva BOM engine", () => {
  it("uses catalog profile codes and emits traceable reinforcement", () => {
    const bom = buildBom({ type: "sliding_2track_2panel", width: 1800, height: 1500, hasMesh: true });
    expect(bom.lines.length).toBeGreaterThan(0);
    expect(bom.lines.some((line) => line.profileId === "PS62-UF-02")).toBe(true);
    expect(bom.lines.some((line) => line.kind === "reinforcement")).toBe(true);
    expect(bom.priceBreakdown?.grandTotal).toBeGreaterThan(0);
    expect(bom.cuts.every((cut) => cut.stockMm > 0)).toBe(true);
  });

  it("never reuses an offcut belonging to another profile", () => {
    const result = optimizeCuts(
      [{ profileId: "PS62-UF-02", lengthMm: 1000, qty: 1, stockMm: 5800 }],
      6000,
      [{ profileId: "PS62-US-03", lengthMm: 5000 }],
    );
    expect(result.offcutReuse).toBe(0);
    expect(result.barsUsed).toBe(1);
  });

  it("honours the selected profile system and emits per-piece RI cuts", () => {
    const sliding = getProfileCodesForType("casement_single", "PROMINANCE INVENTA SLIDING SERIES");
    expect(sliding.frame).toBe("PS62-UF-02");
    const bom = buildBom({ type: "casement_single", width: 1200, height: 1200, system: "PROMINANCE INVENTA CASEMENT SERIES" });
    const profileMm = bom.lines.filter((line) => line.kind === "profile").reduce((sum, line) => sum + line.lengthMm * line.qty, 0);
    const riMm = bom.lines.filter((line) => line.kind === "reinforcement").reduce((sum, line) => sum + line.lengthMm * line.qty, 0);
    expect(riMm).toBeLessThan(profileMm);
    expect(bom.lines.filter((line) => line.kind === "hardware").length).toBeGreaterThan(1);
  });

  it("charges kerf between cuts and keeps stock tolerance out of usable space", () => {
    const result = optimizeCuts([{ profileId: "P", lengthMm: 2990, qty: 2, stockMm: 6000 }], 6000, [], 3, 10);
    expect(result.barsUsed).toBe(1);
    expect(result.bars[0]?.offcut).toBe(1);
  });

  it("tracks only consumed offcut IDs and excludes unused offcuts from barsUsed", () => {
    const result = optimizeCuts(
      [{ profileId: "PS62-UF-02", lengthMm: 1000, qty: 1, stockMm: 5800 }],
      5800,
      [
        { id: "oc-used", profileId: "PS62-UF-02", lengthMm: 1200 },
        { id: "oc-unused", profileId: "PS62-UF-02", lengthMm: 2500 },
      ],
    );
    expect(result.barsUsed).toBe(1);
    expect(result.offcutReuse).toBe(1);
    expect(result.consumedOffcutIds).toEqual(["oc-used"]);
  });
});
