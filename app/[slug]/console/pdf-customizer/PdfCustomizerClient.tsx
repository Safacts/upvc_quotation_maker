"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import {
  Download,
  GripVertical,
  MoveHorizontal,
  MoveVertical,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Table2,
} from "lucide-react";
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
type ColumnGroup = "measuredStandard" | "measuredKpr" | "unmeasured";
type PreviewMode = "measured" | "unmeasured";

type DragState =
  | {
      axis: "column";
      group: ColumnGroup;
      leftKey: string;
      rightKey: string;
      startX: number;
      leftStart: number;
      rightStart: number;
      totalWeight: number;
    }
  | {
      axis: "row";
      target: "headerHeight" | "rowMinHeight";
      startY: number;
      startValue: number;
    };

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

function cloneDefault(): PdfLayout {
  return normalizePdfLayout(JSON.parse(JSON.stringify(DEFAULT_PDF_LAYOUT)));
}

function numberValue(value: string, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function safeQuoteFilename(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 70) || "quotation";
}

function columnBoundaryPercent(values: Record<string, number>, columns: readonly string[], index: number): number {
  const total = columns.reduce((sum, key) => sum + Number(values[key] || 0), 0) || 1;
  const through = columns.slice(0, index + 1).reduce((sum, key) => sum + Number(values[key] || 0), 0);
  return (through / total) * 100;
}

export default function PdfCustomizerClient({ slug, initialQuotationId }: Props) {
  const [layout, setLayout] = useState<PdfLayout>(cloneDefault);
  const [quotationId, setQuotationId] = useState(initialQuotationId);
  const [quoteLabel, setQuoteLabel] = useState("Current quotation");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [previewMode, setPreviewMode] = useState<PreviewMode>("measured");
  const [drag, setDrag] = useState<DragState | null>(null);
  const [message, setMessage] = useState("Loading tenant PDF template…");
  const tableStageRef = useRef<HTMLDivElement | null>(null);

  const isKpr = slug.toLowerCase().replace(/[^a-z0-9]/g, "") === "kprupvc";
  const measuredGroup: ColumnGroup = isKpr ? "measuredKpr" : "measuredStandard";
  const measuredColumns = isKpr ? KPR_MEASURED_COLUMNS : STANDARD_MEASURED_COLUMNS;
  const measuredWeights = layout.columns[measuredGroup] as Record<string, number>;

  const directGroup: ColumnGroup = previewMode === "measured" ? measuredGroup : "unmeasured";
  const directColumns = previewMode === "measured" ? measuredColumns : UNMEASURED_COLUMNS;
  const directWeights = layout.columns[directGroup] as Record<string, number>;
  const measuredTotal = useMemo(
    () => Object.values(measuredWeights).reduce((sum, value) => sum + Number(value || 0), 0),
    [measuredWeights],
  );
  const unmeasuredTotal = useMemo(
    () => Object.values(layout.columns.unmeasured).reduce((sum, value) => sum + Number(value || 0), 0),
    [layout.columns.unmeasured],
  );

  useEffect(() => {
    let active = true;
    fetch("/api/console/pdf-customizer", { credentials: "same-origin" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data?.error || "Unable to load template");
        if (!active) return;
        setLayout(normalizePdfLayout(data.layout));
        setMessage(data.updated_at ? "Saved template loaded · " + new Date(data.updated_at).toLocaleString() : "Using the default template");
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
    fetch("/api/console/quotations/" + encodeURIComponent(quotationId), { credentials: "same-origin" })
      .then(async (response) => {
        if (!response.ok) return;
        const data = await response.json();
        if (data?.quotation?.quote_no) setQuoteLabel("Quotation " + data.quotation.quote_no);
      })
      .catch(() => undefined);
  }, [quotationId]);

  useEffect(() => {
    if (!drag) return;

    const onMove = (event: PointerEvent) => {
      if (drag.axis === "row") {
        const limit = drag.target === "headerHeight" ? { min: 10, max: 30 } : { min: 16, max: 80 };
        const value = Math.round(clamp(drag.startValue + event.clientY - drag.startY, limit.min, limit.max) * 2) / 2;
        setLayout((current) => normalizePdfLayout({
          ...current,
          table: { ...current.table, [drag.target]: value },
        }));
        setMessage("Dragging " + (drag.target === "headerHeight" ? "table header height" : "data-row height") + " · " + value.toFixed(1) + " pt");
        return;
      }

      const stageWidth = tableStageRef.current?.getBoundingClientRect().width || 1;
      const pairTotal = drag.leftStart + drag.rightStart;
      const deltaWeight = ((event.clientX - drag.startX) / stageWidth) * drag.totalWeight;
      const left = clamp(Math.round((drag.leftStart + deltaWeight) * 20) / 20, 0.25, pairTotal - 0.25);
      const right = Math.round((pairTotal - left) * 20) / 20;
      setLayout((current) => normalizePdfLayout({
        ...current,
        columns: {
          ...current.columns,
          [drag.group]: {
            ...current.columns[drag.group],
            [drag.leftKey]: left,
            [drag.rightKey]: right,
          },
        },
      }));
      setMessage("Dragging " + (labelMap[drag.leftKey] || drag.leftKey) + " / " + (labelMap[drag.rightKey] || drag.rightKey) + " columns");
    };

    const onUp = () => setDrag(null);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp, { once: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [drag]);

  function updateScalar(section: "page" | "header" | "typography" | "table", key: string, value: number) {
    setLayout((current) => normalizePdfLayout({
      ...current,
      [section]: { ...current[section], [key]: value },
    }));
  }

  function updateColumn(group: ColumnGroup, key: string, value: number) {
    setLayout((current) => normalizePdfLayout({
      ...current,
      columns: { ...current.columns, [group]: { ...current.columns[group], [key]: value } },
    }));
  }

  function startColumnDrag(event: ReactPointerEvent<HTMLButtonElement>, group: ColumnGroup, leftKey: string, rightKey: string) {
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const values = layout.columns[group] as Record<string, number>;
    setDrag({
      axis: "column",
      group,
      leftKey,
      rightKey,
      startX: event.clientX,
      leftStart: Number(values[leftKey] || 0.25),
      rightStart: Number(values[rightKey] || 0.25),
      totalWeight: Object.values(values).reduce((sum, value) => sum + Number(value || 0), 0) || 1,
    });
    setMessage("Drag " + (labelMap[leftKey] || leftKey) + " / " + (labelMap[rightKey] || rightKey) + " boundary");
  }

  function startRowDrag(event: ReactPointerEvent<HTMLButtonElement>, target: "headerHeight" | "rowMinHeight") {
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setDrag({ axis: "row", target, startY: event.clientY, startValue: layout.table[target] });
    setMessage("Drag " + (target === "headerHeight" ? "table header" : "data-row") + " height");
  }

  function handleColumnKey(event: ReactKeyboardEvent<HTMLButtonElement>, group: ColumnGroup, leftKey: string, rightKey: string) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const values = layout.columns[group] as Record<string, number>;
    const pairTotal = Number(values[leftKey] || 0.25) + Number(values[rightKey] || 0.25);
    const delta = (event.key === "ArrowRight" ? 1 : -1) * (event.shiftKey ? 0.5 : 0.1);
    const left = clamp(Math.round((Number(values[leftKey] || 0.25) + delta) * 20) / 20, 0.25, pairTotal - 0.25);
    updateColumn(group, leftKey, left);
    updateColumn(group, rightKey, Math.round((pairTotal - left) * 20) / 20);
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
      anchor.download = safeQuoteFilename(quoteLabel) + "_custom.pdf";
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

  function renderColumnControls(group: ColumnGroup, columns: readonly string[], values: Record<string, number>) {
    const total = Object.values(values).reduce((sum, value) => sum + Number(value || 0), 0) || 1;
    return columns.map((key) => {
      const value = Number(values[key] || 0);
      const percent = value / total * 100;
      return (
        <div key={group + "-" + key} className="vc-pdf-weight-row">
          <label htmlFor={group + "-" + key} className="vc-label">{labelMap[key] || key}</label>
          <input id={group + "-" + key} type="range" min="0.25" max="20" step="0.05" value={value} onChange={(event) => updateColumn(group, key, numberValue(event.target.value, value))} />
          <input aria-label={(labelMap[key] || key) + " weight"} className="vc-input vc-pdf-number" type="number" min="0.25" max="20" step="0.05" value={value} onChange={(event) => updateColumn(group, key, numberValue(event.target.value, value))} />
          <span className="vc-pdf-percent">{percent.toFixed(0)}%</span>
        </div>
      );
    });
  }

  function renderDirectTable() {
    const headerHeight = Math.max(30, layout.table.headerHeight * 1.75);
    const rowHeight = Math.max(34, layout.table.rowMinHeight * 1.75);
    const descriptions = previewMode === "measured"
      ? ["Sample window description", "Sliding door with mesh", "Fixed glazing panel"]
      : ["Installation labour", "Hardware and accessories", "Transport"];

    return (
      <div className="vc-pdf-table-stage" ref={tableStageRef}>
        <div className="vc-pdf-table-header" style={{ minHeight: headerHeight, background: layout.colors.tableHead, borderColor: layout.colors.line }}>
          {directColumns.map((key) => (
            <div key={key} className="vc-pdf-table-cell" style={{ flex: Number(directWeights[key] || 1) + " 1 0", minWidth: 0, padding: layout.typography.cellPadding, fontSize: layout.typography.tableHeaderSize, color: layout.colors.ink, borderColor: layout.colors.line }}>
              {labelMap[key] || key}
            </div>
          ))}
          {directColumns.slice(0, -1).map((key, index) => {
            const next = directColumns[index + 1];
            return (
              <button
                key={"column-grip-" + key}
                type="button"
                className="vc-pdf-resize-column"
                aria-label={"Resize " + (labelMap[key] || key) + " and " + (labelMap[next] || next) + " columns"}
                title="Drag to resize columns · arrow keys also work"
                style={{ left: columnBoundaryPercent(directWeights, directColumns, index) + "%" }}
                onPointerDown={(event) => startColumnDrag(event, directGroup, key, next)}
                onKeyDown={(event) => handleColumnKey(event, directGroup, key, next)}
              >
                <GripVertical size={13} />
              </button>
            );
          })}
          <button type="button" className="vc-pdf-resize-row vc-pdf-resize-row-header" aria-label="Resize table header height" title="Drag to resize table header height" onPointerDown={(event) => startRowDrag(event, "headerHeight")}>
            <MoveVertical size={13} />
          </button>
        </div>

        {descriptions.map((description, index) => (
          <div key={description} className="vc-pdf-table-row" style={{ minHeight: rowHeight, background: index % 2 ? "#fbfcfd" : "#fff", borderColor: layout.colors.line }}>
            {directColumns.map((key, columnIndex) => (
              <div key={key} className="vc-pdf-table-cell" style={{ flex: Number(directWeights[key] || 1) + " 1 0", minWidth: 0, minHeight: rowHeight, padding: layout.typography.cellPadding, fontSize: layout.typography.tableBodySize, color: key === "description" ? layout.colors.ink : layout.colors.muted, borderColor: layout.colors.line, whiteSpace: key === "description" ? "normal" : "nowrap" }}>
                {key === "serial" ? index + 1 : key === "description" ? description : columnIndex % 2 ? "1200" : "Rs. 4,500"}
              </div>
            ))}
            {index === 0 && <button type="button" className="vc-pdf-resize-row vc-pdf-resize-row-data" aria-label="Resize data-row height" title="Drag to resize data-row height" onPointerDown={(event) => startRowDrag(event, "rowMinHeight")}><MoveHorizontal size={13} /></button>}
          </div>
        ))}
      </div>
    );
  }

  const sheetHeaderHeight = Math.max(54, layout.header.bandHeight * 0.9);

  return (
    <div className="vc-pad vc-pdf-page">
      <div className="vc-card vc-pdf-header-card">
        <div className="vc-card-head">
          <div className="vc-card-head-left">
            <SlidersHorizontal size={16} color="var(--vc-accent)" />
            <div>
              <div className="vc-card-title">PDF Customizer</div>
              <div className="vc-muted">Tune quotation PDFs for this client without changing the normal quotation editor.</div>
            </div>
          </div>
          <div className="vc-card-actions">
            <button type="button" className="vc-btn" onClick={() => { setLayout(cloneDefault()); setMessage("Reset to the safe default layout. Save if you want this as the client template."); }}><RotateCcw size={13} /> Reset</button>
            <button type="button" className="vc-btn vc-btn-primary" disabled={saving || loading} onClick={saveTemplate}><Save size={13} />{saving ? "Saving…" : "Save client template"}</button>
          </div>
        </div>
        <div className="vc-pdf-header-note"><strong>Direct editing is on:</strong> drag the gold column grips to change widths, or drag the horizontal grips to change table header and data-row heights. The sliders and number fields below remain available for exact values.</div>
      </div>

      <div className="vc-pdf-grid">
        <section className="vc-card vc-pdf-controls-card">
          <div className="vc-card-head"><span className="vc-card-title"><SlidersHorizontal size={14} /> Layout controls</span><span className="vc-muted">{loading ? "Loading…" : "Live"}</span></div>
          <div className="vc-pdf-controls">
            <div className="vc-field vc-pdf-quotation-field">
              <label className="vc-label" htmlFor="quotation-id">Quotation ID for customized download</label>
              <input id="quotation-id" className="vc-input" value={quotationId} onChange={(event) => setQuotationId(event.target.value)} placeholder="Paste a saved quotation UUID" />
              <span className="vc-muted">This generates a separate customized copy. The normal Download PDF button remains untouched.</span>
            </div>

            <fieldset className="vc-pdf-fieldset">
              <legend>Page and typography</legend>
              <div className="vc-pdf-form-grid">
                <label className="vc-field"><span className="vc-label">Page margin (pt)</span><input className="vc-input" type="number" min="18" max="56" step="1" value={layout.page.margin} onChange={(event) => updateScalar("page", "margin", numberValue(event.target.value, layout.page.margin))} /></label>
                <label className="vc-field"><span className="vc-label">Header band (pt)</span><input className="vc-input" type="number" min="36" max="90" step="1" value={layout.header.bandHeight} onChange={(event) => updateScalar("header", "bandHeight", numberValue(event.target.value, layout.header.bandHeight))} /></label>
                <label className="vc-field"><span className="vc-label">Logo height (pt)</span><input className="vc-input" type="number" min="20" max="72" step="1" value={layout.header.logoHeight} onChange={(event) => updateScalar("header", "logoHeight", numberValue(event.target.value, layout.header.logoHeight))} /></label>
                <label className="vc-field"><span className="vc-label">Table header height</span><input className="vc-input" type="number" min="10" max="30" step="1" value={layout.table.headerHeight} onChange={(event) => updateScalar("table", "headerHeight", numberValue(event.target.value, layout.table.headerHeight))} /></label>
                <label className="vc-field"><span className="vc-label">Minimum row height</span><input className="vc-input" type="number" min="16" max="80" step="1" value={layout.table.rowMinHeight} onChange={(event) => updateScalar("table", "rowMinHeight", numberValue(event.target.value, layout.table.rowMinHeight))} /></label>
                <label className="vc-field"><span className="vc-label">Line spacing</span><input className="vc-input" type="number" min="6" max="18" step="0.5" value={layout.typography.lineSpacing} onChange={(event) => updateScalar("typography", "lineSpacing", numberValue(event.target.value, layout.typography.lineSpacing))} /></label>
                <label className="vc-field"><span className="vc-label">Table header text</span><input className="vc-input" type="number" min="5" max="14" step="0.5" value={layout.typography.tableHeaderSize} onChange={(event) => updateScalar("typography", "tableHeaderSize", numberValue(event.target.value, layout.typography.tableHeaderSize))} /></label>
                <label className="vc-field"><span className="vc-label">Table body text</span><input className="vc-input" type="number" min="5" max="13" step="0.5" value={layout.typography.tableBodySize} onChange={(event) => updateScalar("typography", "tableBodySize", numberValue(event.target.value, layout.typography.tableBodySize))} /></label>
                <label className="vc-field"><span className="vc-label">Cell padding</span><input className="vc-input" type="number" min="1" max="10" step="0.5" value={layout.typography.cellPadding} onChange={(event) => updateScalar("typography", "cellPadding", numberValue(event.target.value, layout.typography.cellPadding))} /></label>
                <label className="vc-field"><span className="vc-label">Border width</span><input className="vc-input" type="number" min="0" max="3" step="0.25" value={layout.table.borderWidth} onChange={(event) => updateScalar("table", "borderWidth", numberValue(event.target.value, layout.table.borderWidth))} /></label>
              </div>
            </fieldset>

            <fieldset className="vc-pdf-fieldset">
              <legend>Measured table column widths</legend>
              <div className="vc-muted vc-pdf-help">Use the slider for a quick change or type an exact weight. The direct preview on the right also edits these by dragging.</div>
              {renderColumnControls(measuredGroup, measuredColumns, measuredWeights)}
            </fieldset>

            <fieldset className="vc-pdf-fieldset">
              <legend>Unmeasured table column widths</legend>
              {renderColumnControls("unmeasured", UNMEASURED_COLUMNS, layout.columns.unmeasured)}
            </fieldset>

            <fieldset className="vc-pdf-fieldset">
              <legend>Sections</legend>
              <div className="vc-pdf-check-grid">
                {(Object.keys(sectionLabels) as Array<keyof PdfLayout["sections"]>).map((key) => (
                  <label key={key}><input type="checkbox" checked={layout.sections[key]} onChange={(event) => updateSection(key, event.target.checked)} />{sectionLabels[key]}</label>
                ))}
              </div>
            </fieldset>

            <fieldset className="vc-pdf-fieldset vc-pdf-colors-fieldset">
              <legend>Document colors</legend>
              <div className="vc-pdf-color-grid">
                {(Object.keys(layout.colors) as Array<keyof PdfLayout["colors"]>).map((key) => (
                  <label key={key} className="vc-field"><span className="vc-label">{key.replace(/([A-Z])/g, " $1")}</span><input type="color" value={layout.colors[key]} onChange={(event) => updateColor(key, event.target.value)} /></label>
                ))}
              </div>
            </fieldset>
          </div>
        </section>

        <section className="vc-card vc-pdf-preview-card">
          <div className="vc-card-head">
            <div className="vc-card-head-left"><Table2 size={14} color="var(--vc-accent)" /><div><div className="vc-card-title">Live layout preview</div><div className="vc-muted">{message}</div></div></div>
            <button type="button" className="vc-btn vc-btn-primary" disabled={rendering || loading} onClick={downloadCustomizedPdf}><Download size={13} />{rendering ? "Rendering…" : "Download " + quoteLabel + " PDF"}</button>
          </div>
          <div className="vc-pdf-preview-toolbar">
            <div className="vc-muted"><strong>Drag mode:</strong> the active table is editable in place.</div>
            <div className="vc-pdf-preview-tabs" role="tablist" aria-label="Table to edit">
              <button type="button" role="tab" aria-selected={previewMode === "measured"} className={previewMode === "measured" ? "vc-btn vc-btn-sm vc-btn-primary" : "vc-btn vc-btn-sm"} onClick={() => setPreviewMode("measured")}>Measured table</button>
              <button type="button" role="tab" aria-selected={previewMode === "unmeasured"} className={previewMode === "unmeasured" ? "vc-btn vc-btn-sm vc-btn-primary" : "vc-btn vc-btn-sm"} onClick={() => setPreviewMode("unmeasured")}>Unmeasured table</button>
            </div>
          </div>

          <div className="vc-preview vc-pdf-preview">
            <div className="vc-pdf-sheet">
              <div className="vc-pdf-sheet-band" style={{ minHeight: sheetHeaderHeight, background: layout.colors.headerBand }}><span>Company header</span><small>{slug}</small></div>
              {layout.sections.customerDetails && <div className="vc-pdf-detail-grid">{["Name", "Reference", "Address", "Contact"].map((item) => <div key={item} style={{ borderColor: layout.colors.line }}><strong>{item}</strong><span>Sample value</span></div>)}</div>}
              <div className="vc-pdf-section-band" style={{ background: layout.colors.headerBand }}>Quotation Details</div>
              {renderDirectTable()}
              <div className="vc-pdf-total-strip" style={{ background: layout.colors.totalsBg, borderColor: layout.colors.headerBand, color: layout.colors.ink }}><span>Grand Total</span><strong>Rs. 0.00</strong></div>
              {layout.sections.bankTerms && <div className="vc-pdf-footer-grid"><div style={{ borderColor: layout.colors.headerBand }}>Bank Details<br /><span>Company Name · Account No · IFSC</span></div><div style={{ borderColor: layout.colors.headerBand }}>Terms &amp; Conditions<br /><span>Payment terms · Validity · Installation notes</span></div></div>}
              {layout.sections.signatures && <div className="vc-pdf-signatures"><span>Authorised Signature</span><span>Customer Signature</span></div>}
            </div>
          </div>
          <div className="vc-pdf-preview-foot"><span><GripVertical size={13} /> Gold grips = column width</span><span><MoveHorizontal size={13} /> Horizontal grip = data-row height</span><span><MoveVertical size={13} /> Header grip = table header height</span><span>Totals: {previewMode === "measured" ? measuredTotal.toFixed(2) : unmeasuredTotal.toFixed(2)} weights</span></div>
        </section>
      </div>
    </div>
  );
}
