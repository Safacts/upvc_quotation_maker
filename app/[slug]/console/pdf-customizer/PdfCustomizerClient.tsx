"use client";

import { useEffect, useMemo, useState } from "react";
import type { CSSProperties } from "react";
import {
  DEFAULT_PDF_LAYOUT,
  KPR_MEASURED_COLUMNS,
  STANDARD_MEASURED_COLUMNS,
  UNMEASURED_COLUMNS,
  normalizePdfLayout,
  pdfColumnLabels,
  type PdfLayout,
} from "@/lib/pdf-customizer";

type Props = { slug: string; initialQuotationId: string };

const labelMap = {
  ...pdfColumnLabels(STANDARD_MEASURED_COLUMNS),
  ...pdfColumnLabels(KPR_MEASURED_COLUMNS),
  ...pdfColumnLabels(UNMEASURED_COLUMNS),
};

const sectionLabels: Record<keyof PdfLayout["sections"], string> = {
  customerDetails: "Customer details",
  bankTerms: "Bank details and terms",
  signatures: "Signature lines",
  cad: "CAD elevation pages",
  bom: "Profile BOM page",
  glassSchedule: "Glass schedule page",
  cuttingSummary: "Cutting summary page",
};

const cardStyle: CSSProperties = {
  border: "1px solid #e7e5e4",
  borderRadius: 14,
  background: "#fff",
  boxShadow: "0 8px 24px rgba(68, 35, 10, .06)",
};

const fieldStyle: CSSProperties = {
  width: "100%",
  minHeight: 36,
  border: "1px solid #d6d3d1",
  borderRadius: 8,
  padding: "7px 9px",
  background: "#fff",
  color: "#292524",
};

function cloneDefault(): PdfLayout {
  return normalizePdfLayout(JSON.parse(JSON.stringify(DEFAULT_PDF_LAYOUT)));
}

function numberValue(value: string, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function safeQuoteFilename(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 70) || "quotation";
}

export default function PdfCustomizerClient({ slug, initialQuotationId }: Props) {
  const [layout, setLayout] = useState<PdfLayout>(cloneDefault);
  const [quotationId, setQuotationId] = useState(initialQuotationId);
  const [quoteLabel, setQuoteLabel] = useState("Current quotation");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [message, setMessage] = useState("Loading tenant PDF template…");

  const isKpr = slug.toLowerCase().replace(/[^a-z0-9]/g, "") === "kprupvc";
  const measuredColumns = isKpr ? KPR_MEASURED_COLUMNS : STANDARD_MEASURED_COLUMNS;
  const measuredWeights = isKpr ? layout.columns.measuredKpr : layout.columns.measuredStandard;

  useEffect(() => {
    let active = true;
    fetch("/api/console/pdf-customizer", { credentials: "same-origin" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data?.error || "Unable to load template");
        if (!active) return;
        setLayout(normalizePdfLayout(data.layout));
        setMessage(data.updated_at ? `Saved template loaded · ${new Date(data.updated_at).toLocaleString()}` : "Using the default template");
      })
      .catch((error) => {
        if (active) setMessage(String(error?.message || "Using the default template"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!quotationId) return;
    fetch(`/api/console/quotations/${encodeURIComponent(quotationId)}`, { credentials: "same-origin" })
      .then(async (response) => {
        if (!response.ok) return;
        const data = await response.json();
        if (data?.quotation?.quote_no) setQuoteLabel(`Quotation ${data.quotation.quote_no}`);
      })
      .catch(() => undefined);
  }, [quotationId]);

  const measuredTotal = useMemo(
    () => Object.values(measuredWeights).reduce((sum, value) => sum + Number(value || 0), 0),
    [measuredWeights],
  );
  const unmeasuredTotal = useMemo(
    () => Object.values(layout.columns.unmeasured).reduce((sum, value) => sum + Number(value || 0), 0),
    [layout.columns.unmeasured],
  );

  function updateScalar(section: "page" | "header" | "typography" | "table", key: string, value: number) {
    setLayout((current) => normalizePdfLayout({
      ...current,
      [section]: { ...current[section], [key]: value },
    }));
  }

  function updateColumn(group: "measuredStandard" | "measuredKpr" | "unmeasured", key: string, value: number) {
    setLayout((current) => normalizePdfLayout({
      ...current,
      columns: { ...current.columns, [group]: { ...current.columns[group], [key]: value } },
    }));
  }

  function updateSection(key: keyof PdfLayout["sections"], value: boolean) {
    setLayout((current) => normalizePdfLayout({
      ...current,
      sections: { ...current.sections, [key]: value },
    }));
  }

  function updateColor(key: keyof PdfLayout["colors"], value: string) {
    setLayout((current) => normalizePdfLayout({
      ...current,
      colors: { ...current.colors, [key]: value },
    }));
  }

  async function saveTemplate() {
    setSaving(true);
    setMessage("Saving tenant template…");
    try {
      const response = await fetch("/api/console/pdf-customizer", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ layout }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || "Unable to save template");
      setLayout(normalizePdfLayout(data.layout));
      setMessage("Template saved for this client. Existing quotation editing was not changed.");
    } catch (error: any) {
      setMessage(String(error?.message || "Save failed"));
    } finally {
      setSaving(false);
    }
  }

  async function downloadCustomizedPdf() {
    if (!quotationId.trim()) {
      setMessage("Enter a saved quotation ID before generating a customized PDF.");
      return;
    }
    setRendering(true);
    setMessage("Rendering customized PDF…");
    try {
      const response = await fetch("/api/console/pdf-customizer/render", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ quotation_id: quotationId.trim(), layout }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error || "Unable to render customized PDF");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${safeQuoteFilename(quoteLabel)}_custom.pdf`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setMessage("Customized PDF downloaded. The normal quotation PDF route is unchanged.");
    } catch (error: any) {
      setMessage(String(error?.message || "PDF generation failed"));
    } finally {
      setRendering(false);
    }
  }

  function renderColumnControls(
    group: "measuredStandard" | "measuredKpr" | "unmeasured",
    columns: readonly string[],
    values: Record<string, number>,
  ) {
    return columns.map((key) => {
      const value = Number(values[key] || 0);
      const percent = value / (group === "unmeasured" ? unmeasuredTotal : measuredTotal) * 100;
      return (
        <div key={`${group}-${key}`} style={{ display: "grid", gridTemplateColumns: "112px minmax(90px, 1fr) 58px 48px", gap: 8, alignItems: "center", marginBottom: 8 }}>
          <label htmlFor={`${group}-${key}`} style={{ fontSize: 12, fontWeight: 650 }}>{labelMap[key] || key}</label>
          <input id={`${group}-${key}`} type="range" min="0.25" max="12" step="0.05" value={value} onChange={(event) => updateColumn(group, key, numberValue(event.target.value, value))} />
          <input aria-label={`${labelMap[key] || key} weight`} style={{ ...fieldStyle, minHeight: 30, padding: "4px 6px" }} type="number" min="0.25" max="12" step="0.05" value={value} onChange={(event) => updateColumn(group, key, numberValue(event.target.value, value))} />
          <span style={{ color: "#78716c", fontSize: 11, textAlign: "right" }}>{percent.toFixed(0)}%</span>
        </div>
      );
    });
  }

  const previewColumns = measuredColumns.map((key) => ({ key, label: labelMap[key] || key, weight: Number(measuredWeights[key] || 1) }));

  return (
    <main style={{ minHeight: "100vh", background: "linear-gradient(135deg,#fffaf5 0%,#f8fafc 100%)", padding: "22px clamp(12px, 3vw, 36px) 48px", color: "#292524" }}>
      <div style={{ maxWidth: 1500, margin: "0 auto" }}>
        <header style={{ ...cardStyle, padding: "20px 22px", marginBottom: 18, display: "flex", flexWrap: "wrap", gap: 14, alignItems: "center", justifyContent: "space-between" }}>
          <div>
            <div style={{ color: "#c2410c", fontSize: 11, fontWeight: 800, letterSpacing: ".12em", textTransform: "uppercase" }}>UPVC Console · New module</div>
            <h1 style={{ margin: "6px 0 5px", fontSize: "clamp(22px, 3vw, 34px)", letterSpacing: "-.03em" }}>PDF Customizer</h1>
            <p style={{ margin: 0, color: "#78716c", maxWidth: 760 }}>Adjust the generated quotation layout without touching the existing quotation editor. Column weights control the final PDF widths; all values are bounded and tenant-scoped.</p>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" onClick={() => { setLayout(cloneDefault()); setMessage("Reset to the safe default layout. Save if you want this as the client template."); }} style={{ ...fieldStyle, width: "auto", cursor: "pointer", fontWeight: 700 }}>Reset</button>
            <button type="button" disabled={saving || loading} onClick={saveTemplate} style={{ ...fieldStyle, width: "auto", cursor: saving ? "wait" : "pointer", background: "#9a3412", color: "#fff", borderColor: "#9a3412", fontWeight: 750 }}>{saving ? "Saving…" : "Save client template"}</button>
          </div>
        </header>

        <div style={{ display: "grid", gridTemplateColumns: "minmax(320px, 460px) minmax(0, 1fr)", gap: 18, alignItems: "start" }}>
          <section style={{ ...cardStyle, padding: 18 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "center", marginBottom: 14 }}>
              <h2 style={{ margin: 0, fontSize: 17 }}>Layout controls</h2>
              <span style={{ color: "#78716c", fontSize: 11 }}>{loading ? "Loading…" : "Live"}</span>
            </div>

            <label style={{ display: "block", fontSize: 12, fontWeight: 700, marginBottom: 5 }}>Quotation ID for customized download</label>
            <input value={quotationId} onChange={(event) => setQuotationId(event.target.value)} placeholder="Paste a saved quotation UUID" style={{ ...fieldStyle, marginBottom: 4 }} />
            <div style={{ fontSize: 11, color: "#78716c", marginBottom: 16 }}>This module generates a separate customized copy. The normal Download PDF button remains untouched.</div>

            <fieldset style={{ border: 0, padding: 0, margin: "0 0 18px" }}>
              <legend style={{ fontWeight: 800, fontSize: 13, marginBottom: 8 }}>Page and typography</legend>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 9 }}>
                <label style={{ fontSize: 12 }}>Page margin (pt)<input style={fieldStyle} type="number" min="18" max="56" step="1" value={layout.page.margin} onChange={(event) => updateScalar("page", "margin", numberValue(event.target.value, layout.page.margin))} /></label>
                <label style={{ fontSize: 12 }}>Header band (pt)<input style={fieldStyle} type="number" min="36" max="90" step="1" value={layout.header.bandHeight} onChange={(event) => updateScalar("header", "bandHeight", numberValue(event.target.value, layout.header.bandHeight))} /></label>
                <label style={{ fontSize: 12 }}>Logo height (pt)<input style={fieldStyle} type="number" min="20" max="72" step="1" value={layout.header.logoHeight} onChange={(event) => updateScalar("header", "logoHeight", numberValue(event.target.value, layout.header.logoHeight))} /></label>
                <label style={{ fontSize: 12 }}>Table header height<input style={fieldStyle} type="number" min="10" max="30" step="1" value={layout.table.headerHeight} onChange={(event) => updateScalar("table", "headerHeight", numberValue(event.target.value, layout.table.headerHeight))} /></label>
                <label style={{ fontSize: 12 }}>Table header text<input style={fieldStyle} type="number" min="5" max="14" step="0.5" value={layout.typography.tableHeaderSize} onChange={(event) => updateScalar("typography", "tableHeaderSize", numberValue(event.target.value, layout.typography.tableHeaderSize))} /></label>
                <label style={{ fontSize: 12 }}>Table body text<input style={fieldStyle} type="number" min="5" max="13" step="0.5" value={layout.typography.tableBodySize} onChange={(event) => updateScalar("typography", "tableBodySize", numberValue(event.target.value, layout.typography.tableBodySize))} /></label>
                <label style={{ fontSize: 12 }}>Cell padding<input style={fieldStyle} type="number" min="1" max="10" step="0.5" value={layout.typography.cellPadding} onChange={(event) => updateScalar("typography", "cellPadding", numberValue(event.target.value, layout.typography.cellPadding))} /></label>
                <label style={{ fontSize: 12 }}>Border width<input style={fieldStyle} type="number" min="0" max="3" step="0.25" value={layout.table.borderWidth} onChange={(event) => updateScalar("table", "borderWidth", numberValue(event.target.value, layout.table.borderWidth))} /></label>
              </div>
            </fieldset>

            <fieldset style={{ border: 0, padding: 0, margin: "0 0 18px" }}>
              <legend style={{ fontWeight: 800, fontSize: 13, marginBottom: 8 }}>Measured table column widths</legend>
              <div style={{ color: "#78716c", fontSize: 11, marginBottom: 10 }}>Increase a weight to give that column more horizontal space. The PDF always fits the available page width.</div>
              {renderColumnControls(isKpr ? "measuredKpr" : "measuredStandard", measuredColumns, measuredWeights)}
            </fieldset>

            <fieldset style={{ border: 0, padding: 0, margin: "0 0 18px" }}>
              <legend style={{ fontWeight: 800, fontSize: 13, marginBottom: 8 }}>Unmeasured table column widths</legend>
              {renderColumnControls("unmeasured", UNMEASURED_COLUMNS, layout.columns.unmeasured)}
            </fieldset>

            <fieldset style={{ border: 0, padding: 0, margin: "0 0 18px" }}>
              <legend style={{ fontWeight: 800, fontSize: 13, marginBottom: 8 }}>Sections</legend>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 7 }}>
                {(Object.keys(sectionLabels) as Array<keyof PdfLayout["sections"]>).map((key) => (
                  <label key={key} style={{ display: "flex", gap: 7, alignItems: "center", fontSize: 12 }}><input type="checkbox" checked={layout.sections[key]} onChange={(event) => updateSection(key, event.target.checked)} />{sectionLabels[key]}</label>
                ))}
              </div>
            </fieldset>

            <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
              <legend style={{ fontWeight: 800, fontSize: 13, marginBottom: 8 }}>Document colors</legend>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
                {(Object.keys(layout.colors) as Array<keyof PdfLayout["colors"]>).map((key) => (
                  <label key={key} style={{ fontSize: 11, color: "#57534e", display: "grid", gap: 4 }}>{key.replace(/([A-Z])/g, " $1")}
                    <input type="color" value={layout.colors[key]} onChange={(event) => updateColor(key, event.target.value)} style={{ width: "100%", height: 34, padding: 2, border: "1px solid #d6d3d1", borderRadius: 7, background: "#fff" }} />
                  </label>
                ))}
              </div>
            </fieldset>
          </section>

          <section style={{ ...cardStyle, padding: 18, minWidth: 0 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", flexWrap: "wrap", marginBottom: 14 }}>
              <div><h2 style={{ margin: 0, fontSize: 17 }}>Live layout preview</h2><div style={{ marginTop: 4, color: "#78716c", fontSize: 12 }}>{message}</div></div>
              <button type="button" disabled={rendering || loading} onClick={downloadCustomizedPdf} style={{ ...fieldStyle, width: "auto", cursor: rendering ? "wait" : "pointer", background: "#166534", color: "#fff", borderColor: "#166534", fontWeight: 750 }}>{rendering ? "Rendering…" : `Download ${quoteLabel} PDF`}</button>
            </div>

            <div style={{ overflowX: "auto", border: "1px solid #d6d3d1", borderRadius: 10, background: "#fafaf9", padding: 16 }}>
              <div style={{ width: "min(100%, 760px)", minWidth: 680, margin: "0 auto", background: "#fff", border: "1px solid #e7e5e4", boxShadow: "0 10px 30px rgba(68,35,10,.08)", padding: `${layout.page.margin}px` }}>
                <div style={{ height: Math.max(40, layout.header.bandHeight / 2), borderRadius: 5, background: layout.colors.headerBand, color: "#fff", display: "grid", placeItems: "center", fontWeight: 800, fontSize: 16, marginBottom: 12 }}>Company header</div>
                {layout.sections.customerDetails && <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: 1, marginBottom: 14 }}>
                  {['Name', 'Reference', 'Address', 'Contact'].map((item) => <div key={item} style={{ border: `1px solid ${layout.colors.line}`, padding: 6, fontSize: 10 }}><strong>{item}</strong> Sample value</div>)}
                </div>}
                <div style={{ background: layout.colors.headerBand, color: "#fff", padding: "5px 7px", fontWeight: 800, fontSize: layout.typography.sectionSize }}>Quotation Details</div>
                <div style={{ display: "flex", width: "100%", marginTop: 2, background: layout.colors.tableHead, border: `${layout.table.borderWidth}px solid ${layout.colors.line}` }}>
                  {previewColumns.map((column) => <div key={column.key} style={{ flex: `${column.weight} 1 0`, minWidth: 0, padding: layout.typography.cellPadding, fontSize: layout.typography.tableHeaderSize, fontWeight: 800, borderRight: `${layout.table.borderWidth}px solid ${layout.colors.line}`, overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>{column.label}</div>)}
                </div>
                {["Sample window description", "Sliding door with mesh", "Fixed glazing panel"].map((description, index) => <div key={description} style={{ display: "flex", width: "100%", border: `${layout.table.borderWidth}px solid ${layout.colors.line}`, borderTop: 0, background: index % 2 ? "#fffaf5" : "#fff" }}>
                  {previewColumns.map((column, columnIndex) => <div key={column.key} style={{ flex: `${column.weight} 1 0`, minWidth: 0, minHeight: 38, padding: layout.typography.cellPadding, fontSize: layout.typography.tableBodySize, borderRight: `${layout.table.borderWidth}px solid ${layout.colors.line}`, overflow: "hidden", whiteSpace: column.key === "description" ? "normal" : "nowrap", color: column.key === "description" ? layout.colors.ink : layout.colors.muted }}>{column.key === "serial" ? index + 1 : column.key === "description" ? description : columnIndex % 2 ? "1200" : "Rs. 4,500"}</div>)}
                </div>)}
                <div style={{ marginTop: 14, background: layout.colors.totalsBg, borderTop: `2px solid ${layout.colors.headerBand}`, padding: 9, display: "flex", justifyContent: "space-between", fontWeight: 800 }}>Grand Total <span>Rs. 0.00</span></div>
                {layout.sections.bankTerms && <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 18 }}><div style={{ borderTop: `4px solid ${layout.colors.headerBand}`, paddingTop: 7, fontSize: 11 }}>Bank Details<br />Company Name<br />Account No<br />IFSC</div><div style={{ borderTop: `4px solid ${layout.colors.headerBand}`, paddingTop: 7, fontSize: 11 }}>Terms &amp; Conditions<br />Payment terms<br />Validity<br />Installation notes</div></div>}
                {layout.sections.signatures && <div style={{ display: "flex", justifyContent: "space-between", marginTop: 24, fontSize: 11, fontWeight: 700 }}><span>Authorised Signature</span><span>Customer Signature</span></div>}
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12, color: "#78716c", fontSize: 11 }}>
              <span>Measured width total: {measuredTotal.toFixed(2)} weights</span><span>•</span><span>Unmeasured width total: {unmeasuredTotal.toFixed(2)} weights</span><span>•</span><span>Tenant: {slug}</span>
            </div>
          </section>
        </div>
      </div>
      <style>{`@media (max-width: 980px) { main > div > div { grid-template-columns: 1fr !important; } }`}</style>
    </main>
  );
}
