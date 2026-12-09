"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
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
  BANK_TERMS_COLUMNS,
  CUSTOMER_DETAIL_COLUMNS,
  DEFAULT_PDF_LAYOUT,
  KPR_MEASURED_COLUMNS,
  STANDARD_MEASURED_COLUMNS,
  TOTAL_COLUMNS,
  UNMEASURED_COLUMNS,
  normalizePdfLayout,
  pdfColumnLabels,
  type PdfLayout,
} from "@/lib/pdf-customizer";

type Props = { slug: string; initialQuotationId: string };
type ColumnGroup = "measuredStandard" | "measuredKpr" | "unmeasured" | "customerDetails" | "bankTerms" | "totals";
type TableGroup = "measuredStandard" | "measuredKpr" | "unmeasured";

type DragState =
  | { axis: "column"; group: ColumnGroup; leftKey: string; rightKey: string; startX: number; leftStart: number; rightStart: number; totalWeight: number }
  | { axis: "row"; target: "headerHeight" | "rowMinHeight" | "fieldMinHeight"; startY: number; startValue: number };

type PreviewBranding = {
  companyName: string;
  companyAddress: string;
  companyProprietor: string;
  companyContact: string;
  gstNumber: string;
  logoUrl: string;
  watermarkUrl: string;
  bankName: string;
  bankBranch: string;
  bankAccountNo: string;
  bankIfsc: string;
  termsAndConditions: string[];
};

type PreviewQuotation = {
  quotation: {
    id: string;
    client_id: string;
    quote_no: string;
    date: string | null;
    customer_name: string;
    contact_no: string;
    email: string;
    address: string;
    reference: string;
    supplier_company: string;
    status: string;
    transport_cost: number;
    include_gst: boolean;
    gst_percentage: number;
    is_interstate: boolean;
    advance_paid: number;
  };
  measured_items: Array<{ id: string; code: string; description: string; glass: string; width: number; height: number; units: number; rate: number }>;
  unmeasured_items: Array<{ id: string; description: string; units: number; rate: number }>;
  totals: Record<string, number>;
  branding: PreviewBranding;
};

const labelMap = {
  ...pdfColumnLabels(STANDARD_MEASURED_COLUMNS),
  ...pdfColumnLabels(KPR_MEASURED_COLUMNS),
  ...pdfColumnLabels(UNMEASURED_COLUMNS),
  name: "Name",
  reference: "Reference",
  address: "Address",
  contact: "Contact No",
  bank: "Bank Details",
  terms: "Terms & Conditions",
  leftLabel: "Left label",
  leftValue: "Left value",
  rightLabel: "Right label",
  rightValue: "Right value",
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

function money(value: unknown): string {
  const n = Number(value || 0);
  return `Rs. ${Number.isFinite(n) ? n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "0.00"}`;
}

function decimal(value: unknown, digits = 2): string {
  const n = Number(value || 0);
  return Number.isFinite(n) ? n.toFixed(digits) : (0).toFixed(digits);
}

function fmtDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("en-IN");
}

function columnBoundaryPercent(values: Record<string, number>, columns: readonly string[], index: number): number {
  const total = columns.reduce((sum, key) => sum + Number(values[key] || 0), 0) || 1;
  const through = columns.slice(0, index + 1).reduce((sum, key) => sum + Number(values[key] || 0), 0);
  return (through / total) * 100;
}

function tableHeaderLabel(key: string): string {
  if (key === "width") return "W";
  if (key === "height") return "H";
  if (key === "totalSft") return "T.SFT";
  return labelMap[key] || key;
}

export default function PdfCustomizerClient({ slug, initialQuotationId }: Props) {
  const [layout, setLayout] = useState<PdfLayout>(cloneDefault);
  const [quotationId, setQuotationId] = useState(initialQuotationId);
  const [quotation, setQuotation] = useState<PreviewQuotation | null>(null);
  const [branding, setBranding] = useState<PreviewBranding | null>(null);
  const [quotationStatus, setQuotationStatus] = useState<"idle" | "loading" | "ready" | "error">(initialQuotationId ? "loading" : "idle");
  const [quotationError, setQuotationError] = useState("");
  const [templateMessage, setTemplateMessage] = useState("Loading tenant PDF template…");
  const [interactionMessage, setInteractionMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [drag, setDrag] = useState<DragState | null>(null);
  const stageRefs = useRef<Partial<Record<ColumnGroup, HTMLDivElement | null>>>({});

  const isKpr = slug.toLowerCase().replace(/[^a-z0-9]/g, "") === "kprupvc";
  const measuredGroup: TableGroup = isKpr ? "measuredKpr" : "measuredStandard";
  const measuredColumns = isKpr ? KPR_MEASURED_COLUMNS : STANDARD_MEASURED_COLUMNS;
  const measuredWeights = layout.columns[measuredGroup] as Record<string, number>;
  const quoteLabel = quotation?.quotation.quote_no ? `Quotation ${quotation.quotation.quote_no}` : "quotation";
  const activeBranding = quotation?.branding || branding;

  const measuredTotal = useMemo(() => Object.values(measuredWeights).reduce((sum, value) => sum + Number(value || 0), 0), [measuredWeights]);
  const unmeasuredTotal = useMemo(() => Object.values(layout.columns.unmeasured).reduce((sum, value) => sum + Number(value || 0), 0), [layout.columns.unmeasured]);

  useEffect(() => {
    let active = true;
    fetch("/api/console/pdf-customizer", { credentials: "same-origin" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data?.error || "Unable to load template");
        if (!active) return;
        setLayout(normalizePdfLayout(data.layout));
        if (data.branding) setBranding(data.branding as PreviewBranding);
        setTemplateMessage(data.updated_at ? "Saved client template loaded · " + new Date(data.updated_at).toLocaleString() : "Using the default client template");
      })
      .catch((error) => { if (active) setTemplateMessage(String(error?.message || "Using the default client template")); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  // The preview reacts to typing/pasting. Both UUIDs and customer-facing quote numbers work.
  useEffect(() => {
    const query = quotationId.trim();
    if (!query) {
      setQuotation(null);
      setQuotationError("");
      setQuotationStatus("idle");
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setQuotationStatus("loading");
      setQuotationError("");
      try {
        const response = await fetch(`/api/console/pdf-customizer/quotation?query=${encodeURIComponent(query)}`, { credentials: "same-origin", signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data?.error || "Quotation not found");
        setQuotation(data as PreviewQuotation);
        if (data.branding) setBranding(data.branding as PreviewBranding);
        setQuotationStatus("ready");
      } catch (error: any) {
        if (error?.name === "AbortError") return;
        setQuotation(null);
        setQuotationError(String(error?.message || "Unable to load quotation"));
        setQuotationStatus("error");
      }
    }, 350);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [quotationId]);

  useEffect(() => {
    if (!drag) return;
    const onMove = (event: PointerEvent) => {
      if (drag.axis === "row") {
        const limit = drag.target === "headerHeight"
          ? { min: 10, max: 30 }
          : drag.target === "rowMinHeight"
            ? { min: 16, max: 80 }
            : { min: 18, max: 120 };
        const value = Math.round(clamp(drag.startValue + event.clientY - drag.startY, limit.min, limit.max) * 2) / 2;
        setLayout((current) => normalizePdfLayout({ ...current, table: { ...current.table, [drag.target]: value } }));
        const label = drag.target === "headerHeight" ? "table header height" : drag.target === "rowMinHeight" ? "data-row height" : "field height";
        setInteractionMessage("Dragging " + label + " · " + value.toFixed(1) + " pt");
        return;
      }
      const stageWidth = stageRefs.current[drag.group]?.getBoundingClientRect().width || 1;
      const pairTotal = drag.leftStart + drag.rightStart;
      const deltaWeight = ((event.clientX - drag.startX) / stageWidth) * drag.totalWeight;
      const left = clamp(Math.round((drag.leftStart + deltaWeight) * 20) / 20, 0.25, pairTotal - 0.25);
      const right = Math.round((pairTotal - left) * 20) / 20;
      setLayout((current) => normalizePdfLayout({ ...current, columns: { ...current.columns, [drag.group]: { ...current.columns[drag.group], [drag.leftKey]: left, [drag.rightKey]: right } } }));
      setInteractionMessage("Dragging " + (labelMap[drag.leftKey] || drag.leftKey) + " / " + (labelMap[drag.rightKey] || drag.rightKey) + " columns");
    };
    const onUp = () => setDrag(null);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp, { once: true });
    return () => { window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp); };
  }, [drag]);

  function updateScalar(section: "page" | "header" | "typography" | "table", key: string, value: number) {
    setLayout((current) => normalizePdfLayout({ ...current, [section]: { ...current[section], [key]: value } }));
  }

  function updateColumn(group: ColumnGroup, key: string, value: number) {
    setLayout((current) => normalizePdfLayout({ ...current, columns: { ...current.columns, [group]: { ...current.columns[group], [key]: value } } }));
  }

  function startColumnDrag(event: ReactPointerEvent<HTMLButtonElement>, group: ColumnGroup, leftKey: string, rightKey: string) {
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const values = layout.columns[group] as Record<string, number>;
    setDrag({ axis: "column", group, leftKey, rightKey, startX: event.clientX, leftStart: Number(values[leftKey] || 0.25), rightStart: Number(values[rightKey] || 0.25), totalWeight: Object.values(values).reduce((sum, value) => sum + Number(value || 0), 0) || 1 });
    setInteractionMessage("Drag " + (labelMap[leftKey] || leftKey) + " / " + (labelMap[rightKey] || rightKey) + " boundary");
  }

  function startRowDrag(event: ReactPointerEvent<HTMLButtonElement>, target: "headerHeight" | "rowMinHeight" | "fieldMinHeight") {
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setDrag({ axis: "row", target, startY: event.clientY, startValue: layout.table[target] });
    setInteractionMessage("Drag " + (target === "headerHeight" ? "table header" : target === "rowMinHeight" ? "data-row" : "field") + " height");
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
    setLayout((current) => normalizePdfLayout({ ...current, sections: { ...current.sections, [key]: value } }));
  }

  function updateColor(key: keyof PdfLayout["colors"], value: string) {
    setLayout((current) => normalizePdfLayout({ ...current, colors: { ...current.colors, [key]: value } }));
  }

  async function saveTemplate() {
    setSaving(true);
    setInteractionMessage("Saving tenant template…");
    try {
      const response = await fetch("/api/console/pdf-customizer", { method: "PATCH", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ layout }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || "Unable to save template");
      setLayout(normalizePdfLayout(data.layout));
      setInteractionMessage("Template saved for this client. The existing quotation editor was not changed.");
    } catch (error: any) {
      setInteractionMessage(String(error?.message || "Save failed"));
    } finally {
      setSaving(false);
    }
  }

  async function downloadCustomizedPdf() {
    if (!quotation?.quotation.id) {
      setInteractionMessage("Paste a quotation ID or quotation number and wait for the real preview to load first.");
      return;
    }
    setRendering(true);
    setInteractionMessage("Rendering the customized PDF from this quotation…");
    try {
      const response = await fetch("/api/console/pdf-customizer/render", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ quotation_id: quotation.quotation.id, layout }) });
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
      setInteractionMessage("Customized PDF downloaded from the same data shown in the preview.");
    } catch (error: any) {
      setInteractionMessage(String(error?.message || "PDF generation failed"));
    } finally {
      setRendering(false);
    }
  }

  function renderColumnControls(group: ColumnGroup, columns: readonly string[], values: Record<string, number>) {
    const total = Object.values(values).reduce((sum, value) => sum + Number(value || 0), 0) || 1;
    return columns.map((key) => {
      const value = Number(values[key] || 0);
      return (
        <div key={group + "-" + key} className="vc-pdf-weight-row">
          <label htmlFor={group + "-" + key} className="vc-label">{labelMap[key] || key}</label>
          <input id={group + "-" + key} type="range" min="0.25" max="20" step="0.05" value={value} onChange={(event) => updateColumn(group, key, numberValue(event.target.value, value))} />
          <input aria-label={(labelMap[key] || key) + " weight"} className="vc-input vc-pdf-number" type="number" min="0.25" max="20" step="0.05" value={value} onChange={(event) => updateColumn(group, key, numberValue(event.target.value, value))} />
          <span className="vc-pdf-percent">{(value / total * 100).toFixed(0)}%</span>
        </div>
      );
    });
  }

  function renderColumnGrips(group: ColumnGroup, columns: readonly string[], values: Record<string, number>) {
    return columns.slice(0, -1).map((key, index) => {
      const next = columns[index + 1];
      return <button key={group + "-column-grip-" + key} type="button" className="vc-pdf-resize-column" aria-label={`Resize ${labelMap[key] || key} and ${labelMap[next] || next} columns`} title="Drag to resize columns · arrow keys also work" style={{ left: columnBoundaryPercent(values, columns, index) + "%" }} onPointerDown={(event) => startColumnDrag(event, group, key, next)} onKeyDown={(event) => handleColumnKey(event, group, key, next)}><GripVertical size={13} /></button>;
    });
  }

  function measuredCell(key: string, item: PreviewQuotation["measured_items"][number], index: number): string {
    const unitSft = item.width > 0 && item.height > 0 ? (item.width / 304.8) * (item.height / 304.8) : 0;
    const totalSft = unitSft * item.units;
    const values: Record<string, string> = {
      serial: String(index + 1), code: item.code || "—", description: item.description || "—", width: decimal(item.width, 0), height: decimal(item.height, 0), units: decimal(item.units, 0), glass: item.glass || "—", sft: decimal(unitSft), totalSft: decimal(totalSft), rate: money(item.rate), total: money(totalSft * item.rate),
    };
    return values[key] || "—";
  }

  function unmeasuredCell(key: string, item: PreviewQuotation["unmeasured_items"][number], index: number): string {
    const values: Record<string, string> = { serial: String(index + 1), description: item.description || "—", units: decimal(item.units, 0), rate: money(item.rate), total: money(item.units * item.rate) };
    return values[key] || "—";
  }

  function renderDirectTable(group: TableGroup, items: PreviewQuotation["measured_items"] | PreviewQuotation["unmeasured_items"], title: string) {
    const isMeasured = group !== "unmeasured";
    const columns = group === "unmeasured" ? UNMEASURED_COLUMNS : group === "measuredKpr" ? KPR_MEASURED_COLUMNS : STANDARD_MEASURED_COLUMNS;
    const values = layout.columns[group] as Record<string, number>;
    const headerHeight = Math.max(30, layout.table.headerHeight * 1.75);
    const rowHeight = Math.max(34, layout.table.rowMinHeight * 1.75);
    const hasItems = items.length > 0;
    const rows = hasItems ? items : [null];
    return (
      <div className="vc-pdf-live-section">
        <div className="vc-pdf-section-band" style={{ background: layout.colors.headerBand }}><span>{title}</span><small>{hasItems ? `${items.length} item${items.length === 1 ? "" : "s"}` : "No items"}</small></div>
        <div className="vc-pdf-table-stage" ref={(node) => { stageRefs.current[group] = node; }}>
          <div className="vc-pdf-table-header" style={{ minHeight: headerHeight, background: layout.colors.tableHead, borderColor: layout.colors.line }}>
            {columns.map((key) => <div key={key} className="vc-pdf-table-cell" style={{ flex: Number(values[key] || 1) + " 1 0", minWidth: 0, padding: layout.typography.cellPadding, fontSize: layout.typography.tableHeaderSize, color: layout.colors.ink, borderColor: layout.colors.line }}>{tableHeaderLabel(key)}</div>)}
            {renderColumnGrips(group, columns, values)}
            <button type="button" className="vc-pdf-resize-row vc-pdf-resize-row-header" aria-label={`Resize ${title} header height`} title="Drag to resize table header height" onPointerDown={(event) => startRowDrag(event, "headerHeight")}><MoveVertical size={13} /></button>
          </div>
          {rows.map((rawItem, index) => {
            const item = rawItem as any;
            const description = item ? item.description : "No items in this section";
            return (
              <div key={item?.id || "empty-row"} className="vc-pdf-table-row" style={{ minHeight: rowHeight, background: index % 2 ? "#fbfcfd" : "#fff", borderColor: layout.colors.line }}>
                {columns.map((key) => <div key={key} className="vc-pdf-table-cell" style={{ flex: Number(values[key] || 1) + " 1 0", minWidth: 0, minHeight: rowHeight, padding: layout.typography.cellPadding, fontSize: layout.typography.tableBodySize, color: key === "description" ? layout.colors.ink : layout.colors.muted, borderColor: layout.colors.line, whiteSpace: key === "description" ? "normal" : "nowrap" }}>{!item ? (key === "description" ? description : "—") : isMeasured ? measuredCell(key, item, index) : unmeasuredCell(key, item, index)}</div>)}
                {index === 0 && <button type="button" className="vc-pdf-resize-row vc-pdf-resize-row-data" aria-label={`Resize ${title} data-row height`} title="Drag to resize data-row height" onPointerDown={(event) => startRowDrag(event, "rowMinHeight")}><MoveHorizontal size={13} /></button>}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  function renderCustomerDetails() {
    if (!layout.sections.customerDetails || !quotation) return null;
    const values = layout.columns.customerDetails as Record<string, number>;
    const fieldHeight = Math.max(18, layout.table.fieldMinHeight);
    const fields = [["Name", quotation.quotation.customer_name], ["Reference", quotation.quotation.reference], ["Address", quotation.quotation.address], ["Contact No", quotation.quotation.contact_no]];
    return <><div className="vc-pdf-section-band" style={{ background: layout.colors.headerBand }}>Customer Details</div><div className="vc-pdf-detail-grid vc-pdf-resizable-grid" ref={(node) => { stageRefs.current.customerDetails = node; }}>{fields.map(([label, value], index) => <div key={label} style={{ flex: Number(values[CUSTOMER_DETAIL_COLUMNS[index]] || 1) + " 1 0", minHeight: fieldHeight, borderColor: layout.colors.line }}><strong>{label}</strong><span>{value || "—"}</span></div>)}{renderColumnGrips("customerDetails", CUSTOMER_DETAIL_COLUMNS, values)}<button type="button" className="vc-pdf-resize-row vc-pdf-resize-row-field" aria-label="Resize customer detail field height" title="Drag to resize customer detail field height" onPointerDown={(event) => startRowDrag(event, "fieldMinHeight")}><MoveHorizontal size={13} /></button></div>{quotation.quotation.supplier_company && <div className="vc-pdf-supplier-line" style={{ borderColor: layout.colors.line, minHeight: fieldHeight }}><strong>Supplier Company</strong><span>{quotation.quotation.supplier_company}</span></div>}</>;
  }

  function renderTotals() {
    if (!quotation) return null;
    const values = layout.columns.totals as Record<string, number>;
    const fieldHeight = Math.max(18, layout.table.fieldMinHeight);
    const totals = quotation.totals || {};
    const tax: [string, string] = Number(totals.gstPercentage || 0) > 0 ? quotation.quotation.is_interstate ? [`IGST @ ${decimal(totals.gstPercentage)}%`, money(totals.gstAmount)] : [`CGST @ ${decimal(Number(totals.gstPercentage) / 2)}%`, money((Number(totals.gstAmount) || 0) / 2)] : ["", ""];
    const rows: Array<[string, string, string, string]> = [["Total SFT", decimal(totals.totalSqft), "Subtotal", money(totals.subtotal)], ["Transport", money(totals.transport), tax[0], tax[1]], ...(Number(totals.gstPercentage || 0) > 0 && !quotation.quotation.is_interstate ? [["", "", `SGST @ ${decimal(Number(totals.gstPercentage) / 2)}%`, money((Number(totals.gstAmount) || 0) / 2)] as [string, string, string, string]] : []), ["", "", "Grand Total", money(totals.grandTotal)], ...(Number(totals.advancePaid || 0) > 0 ? [["Advance Paid", `- ${money(totals.advancePaid)}`, "Remaining Balance", money(totals.balanceDue)] as [string, string, string, string]] : [])];
    return <div className="vc-pdf-total-table" ref={(node) => { stageRefs.current.totals = node; }}>{rows.map((row, rowIndex) => <div key={rowIndex} className="vc-pdf-total-row" style={{ minHeight: fieldHeight, background: layout.colors.totalsBg, borderColor: layout.colors.line }}>{[row[0], row[1], row[2], row[3]].map((cell, index) => <span key={index} style={{ flex: Number(values[TOTAL_COLUMNS[index]] || 1) + " 1 0", color: layout.colors.ink, borderColor: layout.colors.line, fontWeight: index === 0 || index === 2 ? 700 : 400 }}>{cell || " "}</span>)}{rowIndex === 0 && renderColumnGrips("totals", TOTAL_COLUMNS, values)}{rowIndex === 0 && <button type="button" className="vc-pdf-resize-row vc-pdf-resize-row-field" aria-label="Resize totals field height" title="Drag to resize totals field height" onPointerDown={(event) => startRowDrag(event, "fieldMinHeight")}><MoveHorizontal size={13} /></button>}</div>)}<div className="vc-pdf-amount-words" style={{ minHeight: fieldHeight + 4, borderColor: layout.colors.headerBand, color: layout.colors.ink }}><strong>{Number(totals.advancePaid || 0) > 0 ? "Remaining Amount in Words" : "Amount in Words"}</strong><span>{money(Number(totals.advancePaid || 0) > 0 ? totals.balanceDue : totals.grandTotal)}</span></div></div>;
  }

  function renderBankTerms() {
    if (!layout.sections.bankTerms || !quotation) return null;
    const values = layout.columns.bankTerms as Record<string, number>;
    const fieldHeight = Math.max(18, layout.table.fieldMinHeight);
    const bank = activeBranding || {} as PreviewBranding;
    return <div className="vc-pdf-footer-grid vc-pdf-resizable-grid" ref={(node) => { stageRefs.current.bankTerms = node; }}><div style={{ flex: Number(values.bank || 1) + " 1 0", minHeight: fieldHeight, borderColor: layout.colors.headerBand }}><strong>Bank Details</strong><span>{bank.companyName || "—"}</span><span>{bank.bankName || "—"}{bank.bankBranch ? ` · ${bank.bankBranch}` : ""}</span><span>Account No: {bank.bankAccountNo || "—"}</span><span>IFSC: {bank.bankIfsc || "—"}</span></div><div style={{ flex: Number(values.terms || 1) + " 1 0", minHeight: fieldHeight, borderColor: layout.colors.headerBand }}><strong>Terms &amp; Conditions</strong>{(bank.termsAndConditions || []).slice(0, 8).map((term) => <span key={term}>{term}</span>)}{(!bank.termsAndConditions || bank.termsAndConditions.length === 0) && <span>—</span>}</div>{renderColumnGrips("bankTerms", BANK_TERMS_COLUMNS, values)}<button type="button" className="vc-pdf-resize-row vc-pdf-resize-row-field" aria-label="Resize bank and terms field height" title="Drag to resize bank and terms field height" onPointerDown={(event) => startRowDrag(event, "fieldMinHeight")}><MoveHorizontal size={13} /></button></div>;
  }

  const previewState = quotationStatus === "loading" ? "Loading the quotation data…" : quotationStatus === "error" ? quotationError : "Paste a quotation ID or quotation number above. The real PDF data, logo and totals will appear here automatically.";
  const brand = activeBranding || { companyName: slug, companyAddress: "", companyProprietor: "", companyContact: "", gstNumber: "", logoUrl: "", watermarkUrl: "", bankName: "", bankBranch: "", bankAccountNo: "", bankIfsc: "", termsAndConditions: [] };
  const sheetStyle = { "--vc-pdf-margin": `${layout.page.margin}px` } as CSSProperties;

  return (
    <div className="vc-pad vc-pdf-page">
      <div className="vc-card vc-pdf-header-card">
        <div className="vc-card-head"><div className="vc-card-head-left"><SlidersHorizontal size={16} color="var(--vc-accent)" /><div><div className="vc-card-title">PDF Customizer</div><div className="vc-muted">Tune the real quotation document for this client without changing the normal quotation editor.</div></div></div><div className="vc-card-actions"><button type="button" className="vc-btn" onClick={() => { setLayout(cloneDefault()); setInteractionMessage("Reset to the safe default layout. Save if you want this as the client template."); }}><RotateCcw size={13} /> Reset</button><button type="button" className="vc-btn vc-btn-primary" disabled={saving || loading} onClick={saveTemplate}><Save size={13} />{saving ? "Saving…" : "Save client template"}</button></div></div>
        <div className="vc-pdf-header-note"><strong>Direct editing is on:</strong> drag the gold grips in every table, customer block, totals block and bank/terms block. Exact sliders and number fields remain available below.</div>
      </div>

      <div className="vc-pdf-grid">
        <section className="vc-card vc-pdf-controls-card">
          <div className="vc-card-head"><span className="vc-card-title"><SlidersHorizontal size={14} /> Layout controls</span><span className="vc-muted">{loading ? "Loading…" : "Live"}</span></div>
          <div className="vc-pdf-controls">
            <div className="vc-field vc-pdf-quotation-field"><label className="vc-label" htmlFor="quotation-id">Quotation ID or quotation number</label><input id="quotation-id" className="vc-input" value={quotationId} onChange={(event) => setQuotationId(event.target.value)} placeholder="Paste UUID or e.g. KPRUPVC-25082026-0200" /><span className={quotationStatus === "error" ? "vc-pdf-status vc-pdf-status-error" : quotationStatus === "ready" ? "vc-pdf-status vc-pdf-status-ready" : "vc-muted"}>{quotationStatus === "ready" ? `Loaded ${quoteLabel}` : quotationStatus === "loading" ? "Loading quotation…" : quotationStatus === "error" ? quotationError : "Paste or type; no extra button is needed."}</span></div>
            <fieldset className="vc-pdf-fieldset"><legend>Page and typography</legend><div className="vc-pdf-form-grid"><label className="vc-field"><span className="vc-label">Page margin (pt)</span><input className="vc-input" type="number" min="18" max="56" step="1" value={layout.page.margin} onChange={(event) => updateScalar("page", "margin", numberValue(event.target.value, layout.page.margin))} /></label><label className="vc-field"><span className="vc-label">Header band (pt)</span><input className="vc-input" type="number" min="36" max="90" step="1" value={layout.header.bandHeight} onChange={(event) => updateScalar("header", "bandHeight", numberValue(event.target.value, layout.header.bandHeight))} /></label><label className="vc-field"><span className="vc-label">Logo height (pt)</span><input className="vc-input" type="number" min="20" max="72" step="1" value={layout.header.logoHeight} onChange={(event) => updateScalar("header", "logoHeight", numberValue(event.target.value, layout.header.logoHeight))} /></label><label className="vc-field"><span className="vc-label">Table header height</span><input className="vc-input" type="number" min="10" max="30" step="1" value={layout.table.headerHeight} onChange={(event) => updateScalar("table", "headerHeight", numberValue(event.target.value, layout.table.headerHeight))} /></label><label className="vc-field"><span className="vc-label">Minimum row height</span><input className="vc-input" type="number" min="16" max="80" step="1" value={layout.table.rowMinHeight} onChange={(event) => updateScalar("table", "rowMinHeight", numberValue(event.target.value, layout.table.rowMinHeight))} /></label><label className="vc-field"><span className="vc-label">Minimum field height</span><input className="vc-input" type="number" min="18" max="120" step="1" value={layout.table.fieldMinHeight} onChange={(event) => updateScalar("table", "fieldMinHeight", numberValue(event.target.value, layout.table.fieldMinHeight))} /></label><label className="vc-field"><span className="vc-label">Line spacing</span><input className="vc-input" type="number" min="6" max="18" step="0.5" value={layout.typography.lineSpacing} onChange={(event) => updateScalar("typography", "lineSpacing", numberValue(event.target.value, layout.typography.lineSpacing))} /></label><label className="vc-field"><span className="vc-label">Table header text</span><input className="vc-input" type="number" min="5" max="14" step="0.5" value={layout.typography.tableHeaderSize} onChange={(event) => updateScalar("typography", "tableHeaderSize", numberValue(event.target.value, layout.typography.tableHeaderSize))} /></label><label className="vc-field"><span className="vc-label">Table body text</span><input className="vc-input" type="number" min="5" max="13" step="0.5" value={layout.typography.tableBodySize} onChange={(event) => updateScalar("typography", "tableBodySize", numberValue(event.target.value, layout.typography.tableBodySize))} /></label><label className="vc-field"><span className="vc-label">Cell padding</span><input className="vc-input" type="number" min="1" max="10" step="0.5" value={layout.typography.cellPadding} onChange={(event) => updateScalar("typography", "cellPadding", numberValue(event.target.value, layout.typography.cellPadding))} /></label><label className="vc-field"><span className="vc-label">Border width</span><input className="vc-input" type="number" min="0" max="3" step="0.25" value={layout.table.borderWidth} onChange={(event) => updateScalar("table", "borderWidth", numberValue(event.target.value, layout.table.borderWidth))} /></label></div></fieldset>
            <fieldset className="vc-pdf-fieldset"><legend>Customer detail widths</legend>{renderColumnControls("customerDetails", CUSTOMER_DETAIL_COLUMNS, layout.columns.customerDetails)}</fieldset>
            <fieldset className="vc-pdf-fieldset"><legend>Measured table column widths</legend><div className="vc-muted vc-pdf-help">These match the measured table shown in the document preview.</div>{renderColumnControls(measuredGroup, measuredColumns, measuredWeights)}</fieldset>
            <fieldset className="vc-pdf-fieldset"><legend>Unmeasured table column widths</legend>{renderColumnControls("unmeasured", UNMEASURED_COLUMNS, layout.columns.unmeasured)}</fieldset>
            <fieldset className="vc-pdf-fieldset"><legend>Totals row widths</legend>{renderColumnControls("totals", TOTAL_COLUMNS, layout.columns.totals)}</fieldset>
            <fieldset className="vc-pdf-fieldset"><legend>Bank and terms widths</legend>{renderColumnControls("bankTerms", BANK_TERMS_COLUMNS, layout.columns.bankTerms)}</fieldset>
            <fieldset className="vc-pdf-fieldset"><legend>Sections</legend><div className="vc-pdf-check-grid">{(Object.keys(sectionLabels) as Array<keyof PdfLayout["sections"]>).map((key) => <label key={key}><input type="checkbox" checked={layout.sections[key]} onChange={(event) => updateSection(key, event.target.checked)} />{sectionLabels[key]}</label>)}</div></fieldset>
            <fieldset className="vc-pdf-fieldset vc-pdf-colors-fieldset"><legend>Document colors</legend><div className="vc-pdf-color-grid">{(Object.keys(layout.colors) as Array<keyof PdfLayout["colors"]>).map((key) => <label key={key} className="vc-field"><span className="vc-label">{key.replace(/([A-Z])/g, " $1")}</span><input type="color" value={layout.colors[key]} onChange={(event) => updateColor(key, event.target.value)} /></label>)}</div></fieldset>
          </div>
        </section>

        <section className="vc-card vc-pdf-preview-card">
          <div className="vc-card-head"><div className="vc-card-head-left"><Table2 size={14} color="var(--vc-accent)" /><div><div className="vc-card-title">Real quotation preview</div><div className="vc-muted">{interactionMessage || (quotationStatus === "ready" ? `${quoteLabel} · live data` : templateMessage)}</div></div></div><button type="button" className="vc-btn vc-btn-primary" disabled={rendering || loading || !quotation} onClick={downloadCustomizedPdf}><Download size={13} />{rendering ? "Rendering…" : "Download " + quoteLabel + " PDF"}</button></div>
          <div className="vc-pdf-preview-toolbar"><div className="vc-muted"><strong>One continuous document:</strong> measured and unmeasured sections are shown together, using the same data sent to the final PDF.</div><span className={quotationStatus === "ready" ? "vc-pdf-status vc-pdf-status-ready" : "vc-muted"}>{quotationStatus === "ready" ? "Live quotation loaded" : "Waiting for quotation"}</span></div>
          <div className="vc-preview vc-pdf-preview">
            {!quotation ? <div className="vc-pdf-document-state"><Table2 size={24} /><strong>{previewState}</strong><span>The preview intentionally does not invent sample rows. Load a real quotation to see its logo, customer fields, line items, totals, bank block and terms.</span></div> : <div className="vc-pdf-sheet" style={sheetStyle}>{(brand.watermarkUrl || brand.logoUrl) && <img className="vc-pdf-watermark" src={brand.watermarkUrl || brand.logoUrl} alt="" aria-hidden="true" />}<div className="vc-pdf-sheet-content"><div className="vc-pdf-logo-row" style={{ minHeight: Math.max(24, layout.header.logoHeight * 0.9) }}>{brand.logoUrl ? <img src={brand.logoUrl} alt={brand.companyName + " logo"} style={{ maxHeight: layout.header.logoHeight * 0.9 }} /> : <span className="vc-pdf-no-logo">No logo configured</span>}</div><div className="vc-pdf-sheet-band" style={{ minHeight: Math.max(54, layout.header.bandHeight * 0.9), background: layout.colors.headerBand }}><div><strong>{brand.companyName}</strong><span>{brand.companyAddress || "—"}</span><span>Prop: {brand.companyProprietor || "—"} · Contact: {brand.companyContact || "—"}</span><span>GST No: {brand.gstNumber || "—"}</span></div><small>QUOTATION</small></div><div className="vc-pdf-meta-row"><strong>Quotation No: {quotation.quotation.quote_no || "—"}</strong><span>Date: {fmtDate(quotation.quotation.date)}</span></div>{renderCustomerDetails()}<div className="vc-pdf-section-band" style={{ background: layout.colors.headerBand }}>Quotation Details</div>{renderDirectTable(measuredGroup, quotation.measured_items, "Measured items")}{renderDirectTable("unmeasured", quotation.unmeasured_items, "Add Items without Measurements (Only Quantity)")}{renderTotals()}{renderBankTerms()}{layout.sections.signatures && <div className="vc-pdf-signatures vc-pdf-resizable-grid" style={{ minHeight: Math.max(18, layout.table.fieldMinHeight) }}><span>Authorised Signature</span><span>Customer Signature</span><button type="button" className="vc-pdf-resize-row vc-pdf-resize-row-field" aria-label="Resize signature field height" title="Drag to resize signature field height" onPointerDown={(event) => startRowDrag(event, "fieldMinHeight")}><MoveHorizontal size={13} /></button></div>}</div></div>}
          </div>
          <div className="vc-pdf-preview-foot"><span><GripVertical size={13} /> Gold grips = every column boundary</span><span><MoveHorizontal size={13} /> Row grip = data-row height</span><span><MoveVertical size={13} /> Header grip = table header height</span><span>Measured weights: {measuredTotal.toFixed(2)}</span><span>Unmeasured weights: {unmeasuredTotal.toFixed(2)}</span></div>
        </section>
      </div>
    </div>
  );
}
