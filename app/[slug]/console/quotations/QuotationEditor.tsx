"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Plus, Trash2, Save, ArrowLeft, Printer, UserPlus, Download, Mail, FileText,
  ChevronLeft, ChevronRight, Cuboid, Compass, Share2, ChevronsUpDown,
} from "lucide-react";
import { useConsole, useConsoleStatus, useConsoleAction } from "../ConsoleShell";
import { useUI } from "@/lib/hooks/useUI";
import type { WindowBom } from "@/lib/quotation-editor";

function WhatsAppIcon({ size = 12 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
    </svg>
  );
}

function AutoExpandingTextarea({
  value,
  autoExpand,
  className,
  onFocus,
  onChange,
  onKeyDown,
  ...props
}: {
  value: string;
  autoExpand: boolean;
  className?: string;
  onFocus?: () => void;
  onChange?: (e: React.ChangeEvent<HTMLTextAreaElement>) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  [key: string]: any;
}) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const lastHeightRef = useRef<string>("");

  const adjustHeight = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (autoExpand) {
      el.style.height = "auto";
      const next = `${Math.max(32, el.scrollHeight)}px`;
      if (lastHeightRef.current !== next) {
        lastHeightRef.current = next;
      }
      el.style.height = next;
      if (el.style.overflowY !== "hidden") el.style.overflowY = "hidden";
    } else {
      if (lastHeightRef.current !== "32px") {
        lastHeightRef.current = "32px";
        el.style.height = "32px";
      }
      if (el.style.overflowY !== "auto") el.style.overflowY = "auto";
    }
  }, [autoExpand]);

  useEffect(() => {
    adjustHeight();
  }, [value, autoExpand, adjustHeight]);

  return (
    <textarea
      ref={textareaRef}
      className={className}
      value={value}
      rows={1}
      style={
        autoExpand
          ? { resize: "none", overflowY: "hidden", minHeight: "32px" }
          : { resize: "vertical", minHeight: "32px" }
      }
      onFocus={onFocus}
      onChange={onChange}
      onKeyDown={onKeyDown}
      {...props}
    />
  );
}
import { useUnsavedChangesWarning } from "@/lib/hooks/useHotkeys";
import {
  WindowElevationSvg,
  detectWindowElevationType,
  getWindowElevationTitle,
} from "@/lib/window-elevation";
import { loadCursor, locate, type RecordCursor } from "@/lib/record-nav";
import {
  measuredLineSqft,
  measuredLineTotal,
  unmeasuredLineTotal,
  quotationTotals,
} from "@/lib/pricing";
import {
  formatAmount,
  formatMoney,
  formatSqft,
  toDateInputValue,
} from "@/lib/console-format";
import { QUOTATION_STATUSES } from "@/lib/console-schemas";
import { validateEmail, validatePhone, sanitizePhoneInput, sanitizeNumericInput } from "@/lib/console-validators";
import { LivePreview } from "../_components/LivePreview";

/**
 * QuotationEditor — THE SPLIT-VIEW. This screen is the product.
 *
 * ============================================================================
 *  THE PROBLEM THIS SOLVES
 * ============================================================================
 * KPR's complaint was not "we need more features". It was:
 *
 *     "users can't see what they entered till the end"
 *
 * That is not a screen-size problem, it is a SINGLE-COLUMN, ONE-FIELD-AT-A-TIME
 * MOBILE FORM problem. The mobile app is flawless at what it does — measuring on
 * site — but on a laptop it wastes the one thing a laptop has: room to show
 * everything simultaneously.
 *
 * So four things are visible AT ALL TIMES, and nothing is revealed at the end:
 *   1. every header field (3-column grid, no wizard, no accordion)
 *   2. every line item (editable spreadsheet-style grid)
 *   3. the running totals (subtotal / GST / transport / grand total)
 *   4. a live render of the document the customer will receive
 *
 * ============================================================================
 *  WHY THE TOTALS ARE COMPUTED IN THE BROWSER
 * ============================================================================
 * The preview updates as the user types, so the numbers must be local — a
 * server round trip per keystroke is neither fast enough nor free. The critical
 * detail is that this file computes NOTHING itself: it imports the exact
 * functions (`measuredLineSqft`, `measuredLineTotal`, `quotationTotals`) that
 * the API route and the parity fixtures use. There is no second implementation
 * to drift, which is the entire point of `src/lib/pricing.ts`.
 *
 * The server RECOMPUTES on save and ignores any client-supplied total — a
 * client-supplied amount is a client-supplied price.
 */

export interface MeasuredRow {
  key: string;
  code: string;
  description: string;
  glass: string;
  width: string;
  height: string;
  units: string;
  rate: string;
  bom?: WindowBom;
}

export interface UnmeasuredRow {
  key: string;
  description: string;
  units: string;
  rate: string;
}

export interface QuotationHeader {
  quote_no: string;
  date: string;
  customer_name: string;
  contact_no: string;
  email: string;
  address: string;
  reference: string;
  supplier_company: string;
  status: string;
  transport_cost: string;
  advance_paid: string;
  discount_amount: string;
  discount_percentage: string;
  roundoff: string;
  include_gst: boolean;
  gst_percentage: string;
  is_interstate: boolean;
  customer_id: string | null;
}

export interface EditorInitial {
  header: QuotationHeader;
  measured: MeasuredRow[];
  unmeasured: UnmeasuredRow[];
}

/**
 * Row keys are generated CLIENT-SIDE and are not database ids.
 *
 * React needs a stable key across inserts, deletes and reorders within one
 * editing session. Using the array index instead makes React reuse the wrong DOM
 * node when a row is deleted from the middle — the user watches the value they
 * just typed jump to a different line. A counter is used rather than
 * `crypto.randomUUID()` so that server and client render identically and
 * hydration does not mismatch.
 */
let keySeq = 0;
function nextKey(): string {
  keySeq += 1;
  return "r" + keySeq;
}

export function emptyMeasured(): MeasuredRow {
  return { key: nextKey(), code: "", description: "", glass: "", width: "", height: "", units: "1", rate: "" };
}
export function emptyUnmeasured(): UnmeasuredRow {
  return { key: nextKey(), description: "", units: "1", rate: "" };
}

export function blankHeader(gstPercentage = 18): QuotationHeader {
  return {
    quote_no: "",
    date: new Date().toISOString().slice(0, 10),
    customer_name: "",
    contact_no: "",
    email: "",
    address: "",
    reference: "",
    supplier_company: "",
    status: "draft",
    transport_cost: "0",
    advance_paid: "0",
    discount_amount: "0",
    discount_percentage: "0",
    roundoff: "0",
    include_gst: false,
    gst_percentage: String(gstPercentage),
    is_interstate: false,
    customer_id: null,
  };
}

function isAllowedStatusChoice(fromRaw: string, toRaw: string): boolean {
  const from = (fromRaw || "draft").trim().toLowerCase();
  const to = (toRaw || "draft").trim().toLowerCase();
  if (from === to) return true;
  if (["draft", "sent", "viewed"].includes(from)) {
    return ["sent", "viewed", "approved", "rejected", "expired", "cancelled"].includes(to);
  }
  if (["rejected", "expired", "cancelled"].includes(from)) {
    return ["sent", "viewed"].includes(to);
  }
  const linear: Record<string, string> = {
    approved: "in_production",
    in_production: "dispatched",
    dispatched: "installed",
    installed: "invoiced",
    invoiced: "paid",
  };
  return linear[from] === to;
}

export default function QuotationEditor({
  quotationId,
  initial,
  companyName,
  companyAddress,
  companyContact,
  gstNumber,
}: {
  /** null for a new quotation. */
  quotationId: string | null;
  initial: EditorInitial;
  companyName: string;
  companyAddress?: string;
  companyContact?: string;
  gstNumber?: string;
}) {
  const router = useRouter();
  const { slug, clientId, toast, openQuickCreate } = useConsole();

  const [header, setHeader] = useState<QuotationHeader>(initial.header);
  const [measured, setMeasured] = useState<MeasuredRow[]>(
    initial.measured.length ? initial.measured : [emptyMeasured()],
  );
  const [unmeasured, setUnmeasured] = useState<UnmeasuredRow[]>(initial.unmeasured);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const saveInFlight = useRef(false);
  const editRevision = useRef(0);
  const [saveError, setSaveError] = useState<string | null>(null);
  const emailInFlight = useRef(false);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [focusedMeasured, setFocusedMeasured] = useState(0);
  const [showElevationPreview, setShowElevationPreview] = useState(true);
  const { autoExpandDescription, setAutoExpandDescription, includeCadInPdf, setIncludeCadInPdf } = useUI();
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [savedId, setSavedId] = useState<string | null>(quotationId);
  const [serverStatus, setServerStatus] = useState<string>(initial.header.status || "draft");
  const serverStatusRef = useRef<string>(initial.header.status || "draft");
  const [recoverableDraft, setRecoverableDraft] = useState<{
    header: QuotationHeader;
    measured: MeasuredRow[];
    unmeasured: UnmeasuredRow[];
    savedAt: string;
  } | null>(null);

  const gridRef = useRef<HTMLTableSectionElement>(null);
  const draftStorageKey = `vc:draft:${clientId}:${savedId || "new"}`;

  // The browser-level net under the in-app Esc dirty-check. It only covers tab
  // close / reload / back, where we get a generic dialog and no chance to offer
  // "Save" — the in-app prompt is the good path.
  useUnsavedChangesWarning(dirty);

  // ---- Quote number assignment -------------------------------------------
  // Console is online-only: do NOT burn a sequence number from
  // `quotation_counters` just by opening /new. When `quote_no` is left blank,
  // `POST /api/console/quotations` mints the next sequence number atomically on
  // the first save and fills it back into the editor.

  const markDirty = useCallback(() => {
    editRevision.current += 1;
    setDirty(true);
    setSaveError(null);
  }, []);

  // ---- Local draft recovery (survives offline, refresh, or missing customer) ----
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(`vc:draft:${clientId}:${quotationId || "new"}`);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || !parsed.header) return;
      const ageMs = Date.now() - Number(parsed.ts || 0);
      if (ageMs > 7 * 24 * 60 * 60 * 1000) {
        window.localStorage.removeItem(`vc:draft:${clientId}:${quotationId || "new"}`);
        return;
      }
      const hasContent =
        Boolean(String(parsed.header.customer_name || "").trim()) ||
        (Array.isArray(parsed.measured) && parsed.measured.some((m: any) => m.code || m.description || m.width || m.height || m.rate)) ||
        (Array.isArray(parsed.unmeasured) && parsed.unmeasured.some((u: any) => u.description || u.rate));
      if (hasContent) {
        setRecoverableDraft({
          header: parsed.header,
          measured: Array.isArray(parsed.measured) && parsed.measured.length ? parsed.measured : [emptyMeasured()],
          unmeasured: Array.isArray(parsed.unmeasured) ? parsed.unmeasured : [],
          savedAt: String(parsed.savedAt || ""),
        });
      }
    } catch {
      // Ignore storage errors (private mode / tests).
    }
  }, [clientId, quotationId]);

  useEffect(() => {
    if (!dirty) return;
    const t = window.setTimeout(() => {
      try {
        window.localStorage.setItem(
          draftStorageKey,
          JSON.stringify({
            header,
            measured,
            unmeasured,
            ts: Date.now(),
            savedAt: new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }),
          }),
        );
      } catch {
        // Ignore storage errors.
      }
    }, 350);
    return () => window.clearTimeout(t);
  }, [dirty, draftStorageKey, header, measured, unmeasured]);

  const setHeaderField = useCallback(
    <K extends keyof QuotationHeader>(field: K, value: QuotationHeader[K]) => {
      setHeader((h) => ({ ...h, [field]: value }));
      markDirty();
    },
    [markDirty],
  );

  // ---- Totals -------------------------------------------------------------
  // Recomputed on every render from pricing.ts. Intentionally NOT stored in
  // state: a derived value held in state is a value that can go stale, and a
  // stale grand total on the screen the customer is looking at over your
  // shoulder is the worst possible bug for this product.
  const totals = useMemo(
    () =>
      quotationTotals(
        {
          transport_cost: header.transport_cost,
          include_gst: header.include_gst,
          gst_percentage: header.gst_percentage,
          is_interstate: header.is_interstate,
          advance_paid: header.advance_paid,
          discount_amount: header.discount_amount,
          discount_percentage: header.discount_percentage,
          roundoff: header.roundoff,
        },
        measured.map((m) => ({ width: m.width, height: m.height, units: m.units, rate: m.rate })),
        unmeasured.map((u) => ({ units: u.units, rate: u.rate })),
      ),
    [
      header.transport_cost,
      header.include_gst,
      header.gst_percentage,
      header.is_interstate,
      header.advance_paid,
      header.discount_amount,
      header.discount_percentage,
      header.roundoff,
      measured,
      unmeasured,
    ],
  );

  // ---- Row operations -----------------------------------------------------
  const addMeasured = useCallback(() => {
    setMeasured((rows) => {
      const next = [...rows, emptyMeasured()];
      // Focus the first cell of the new row on the next frame — the DOM node
      // does not exist yet at this point in the update.
      window.requestAnimationFrame(() => {
        const el = gridRef.current?.querySelector<HTMLInputElement>(
          `tr[data-r="${next.length - 1}"] input`,
        );
        el?.focus();
      });
      setFocusedMeasured(next.length - 1);
      return next;
    });
    markDirty();
  }, [markDirty]);

  const removeMeasured = useCallback(
    (index: number) => {
      setMeasured((rows) => {
        // Never leave the grid with zero rows: an empty table gives the user
        // nothing to click and no obvious way back in.
        if (rows.length <= 1) return [emptyMeasured()];
        return rows.filter((_, i) => i !== index);
      });
      setFocusedMeasured((i) => Math.max(0, Math.min(i, measured.length - 2)));
      markDirty();
    },
    [markDirty, measured.length],
  );

  const updateMeasured = useCallback(
    (index: number, field: keyof MeasuredRow, value: string) => {
      setMeasured((rows) => rows.map((r, i) => (i === index ? { ...r, [field]: value } : r)));
      markDirty();
    },
    [markDirty],
  );

  const addUnmeasured = useCallback(() => {
    setUnmeasured((rows) => [...rows, emptyUnmeasured()]);
    markDirty();
  }, [markDirty]);

  const removeUnmeasured = useCallback(
    (index: number) => {
      setUnmeasured((rows) => rows.filter((_, i) => i !== index));
      markDirty();
    },
    [markDirty],
  );

  const updateUnmeasured = useCallback(
    (index: number, field: keyof UnmeasuredRow, value: string) => {
      setUnmeasured((rows) => rows.map((r, i) => (i === index ? { ...r, [field]: value } : r)));
      markDirty();
    },
    [markDirty],
  );

  // ---- Shared validation & payload builder --------------------------------
  const hasMeaningfulContent = useMemo(
    () =>
      Boolean(
        header.customer_name.trim() ||
          header.contact_no.trim() ||
          header.email.trim() ||
          header.address.trim() ||
          header.reference.trim() ||
          measured.some((m) => m.code || m.description || m.width || m.height || m.rate) ||
          unmeasured.some((u) => u.description || u.rate),
      ),
    [header.customer_name, header.contact_no, header.email, header.address, header.reference, measured, unmeasured],
  );

  const validateForm = useCallback(
    (strictContact = false) => {
      const errors: Record<string, string> = {};
      if (!hasMeaningfulContent) {
        errors.customer_name = "Enter customer name or at least one item";
      }
      const emailErr = validateEmail(header.email);
      if (emailErr) {
        errors.email = emailErr;
      }
      if ((header.contact_no || "").trim().length > 40) {
        errors.contact_no = "Phone must be 40 characters or fewer";
      } else if (strictContact) {
        // Non-blocking warning is handled onBlur; keep save permissive for landlines/multiple numbers.
      }
      const gst = Number(header.gst_percentage);
      if (header.include_gst && (isNaN(gst) || gst < 0 || gst > 100)) {
        errors.gst_percentage = "GST must be between 0% and 100%";
      }
      const transport = Number(header.transport_cost);
      if (header.transport_cost && (isNaN(transport) || transport < 0)) {
        errors.transport_cost = "Transport cost cannot be negative";
      }
      const advance = Number(header.advance_paid);
      if (header.advance_paid && (isNaN(advance) || advance < 0)) {
        errors.advance_paid = "Advance paid cannot be negative";
      }
      const discount = Number(header.discount_amount);
      if (header.discount_amount && (isNaN(discount) || discount < 0)) {
        errors.discount_amount = "Discount cannot be negative";
      }
      const discPct = Number(header.discount_percentage);
      if (header.discount_percentage && (isNaN(discPct) || discPct < 0 || discPct > 100)) {
        errors.discount_percentage = "Discount percentage must be between 0% and 100%";
      }

      for (let i = 0; i < measured.length; i++) {
        const m = measured[i];
        if (m.code || m.description || m.width || m.height || m.rate) {
          if (m.description.trim().length > 10000) {
            errors[`measured_items.${i}.description`] = "Must be 10000 characters or fewer";
            errors.measured = `Row ${i + 1}: Description must be 10000 characters or fewer`;
            break;
          }
          const w = Number(m.width);
          const h = Number(m.height);
          const r = Number(m.rate);
          const u = Number(m.units);
          if (m.width && (isNaN(w) || w < 0)) {
            errors[`measured_items.${i}.width`] = "Width cannot be negative";
            errors.measured = `Row ${i + 1}: Width cannot be negative`;
            break;
          }
          if (m.height && (isNaN(h) || h < 0)) {
            errors[`measured_items.${i}.height`] = "Height cannot be negative";
            errors.measured = `Row ${i + 1}: Height cannot be negative`;
            break;
          }
          if (m.rate && (isNaN(r) || r < 0)) {
            errors[`measured_items.${i}.rate`] = "Rate cannot be negative";
            errors.measured = `Row ${i + 1}: Rate cannot be negative`;
            break;
          }
          if (m.units && (isNaN(u) || u < 0)) {
            errors[`measured_items.${i}.units`] = "Units cannot be negative";
            errors.measured = `Row ${i + 1}: Units cannot be negative`;
            break;
          }
        }
      }

      for (let i = 0; i < unmeasured.length; i++) {
        const u = unmeasured[i];
        if (u.description || u.rate) {
          if (u.description.trim().length > 10000) {
            errors[`unmeasured_items.${i}.description`] = "Must be 10000 characters or fewer";
            errors.unmeasured = `Other item ${i + 1}: Description must be 10000 characters or fewer`;
            break;
          }
          const r = Number(u.rate);
          const un = Number(u.units);
          if (u.rate && (isNaN(r) || r < 0)) {
            errors[`unmeasured_items.${i}.rate`] = "Rate cannot be negative";
            errors.unmeasured = `Other item ${i + 1}: Rate cannot be negative`;
            break;
          }
          if (u.units && (isNaN(un) || un < 0)) {
            errors[`unmeasured_items.${i}.units`] = "Qty cannot be negative";
            errors.unmeasured = `Other item ${i + 1}: Qty cannot be negative`;
            break;
          }
        }
      }

      return errors;
    },
    [hasMeaningfulContent, header, measured, unmeasured],
  );

  const buildPayload = useCallback(
    (statusOverride?: string) => ({
      ...header,
      ...(statusOverride ? { status: statusOverride } : {}),
      // Empty rows are dropped rather than rejected. A user who tabs past a
      // blank line should not get a validation error for a row they never
      // intended to fill in.
      measured_items: measured
        .filter((m) => m.code || m.description || m.width || m.height || m.rate)
        .map((m) => ({
          code: m.code,
          description: m.description,
          glass: m.glass,
          width: m.width,
          height: m.height,
          units: m.units,
          rate: m.rate,
          ...(m.bom ? { bom: m.bom } : {}),
        })),
      unmeasured_items: unmeasured
        .filter((u) => u.description || u.rate)
        .map((u) => ({ description: u.description, units: u.units, rate: u.rate })),
    }),
    [header, measured, unmeasured],
  );

  const persistToServer = useCallback(
    async (mode: "manual" | "auto"): Promise<string | null> => {
      if (saveInFlight.current) return null;
      const errors = validateForm(false);
      if (Object.keys(errors).length > 0) {
        setFieldErrors(errors);
        const firstError = Object.values(errors)[0];
        if (mode === "manual") {
          toast(firstError, "err");
        } else {
          setSaveError(`Auto-save paused: ${firstError}. Your changes are still on this screen.`);
        }
        return null;
      }

      if (mode === "manual") setFieldErrors({});
      saveInFlight.current = true;
      const revision = editRevision.current;
      setSaveError(null);
      setSaving(true);
      try {
        const isNew = !savedId;
        const sendRequest = async (statusOverride?: string) => {
          const res = await fetch(
            isNew ? "/api/console/quotations" : `/api/console/quotations/${savedId}`,
            {
              method: isNew ? "POST" : "PATCH",
              headers: { "Content-Type": "application/json" },
              credentials: "same-origin",
              body: JSON.stringify(buildPayload(statusOverride)),
            },
          );
          const data = await res.json().catch(() => null);
          return { res, data };
        };

        let { res, data } = await sendRequest();

        // Self-heal if DB status moved forward externally (e.g. mobile app/share)
        // while the user didn't touch the status field in this tab.
        if (
          !res.ok &&
          res.status === 409 &&
          data?.current_status &&
          header.status === serverStatusRef.current
        ) {
          serverStatusRef.current = data.current_status;
          setServerStatus(data.current_status);
          setHeader((h) => ({ ...h, status: data.current_status }));
          ({ res, data } = await sendRequest(data.current_status));
        }

        if (!res.ok) {
          if (data?.current_status) {
            serverStatusRef.current = data.current_status;
            setServerStatus(data.current_status);
          }
          if (data?.fields) setFieldErrors(data.fields);
          const firstFieldErr = data?.fields ? Object.values(data.fields)[0] : null;
          const detail = String(firstFieldErr || data?.error || "");
          if (mode === "manual") {
            setSaveError(
              detail
                ? `${detail} Your changes are still on this screen. Check the details and choose Retry Save.`
                : "Your changes are still on this screen. Check the details and choose Retry Save.",
            );
            toast(detail || "Save failed", "err");
          } else {
            setSaveError(
              detail
                ? `Auto-save paused: ${detail} Your changes are still on this screen. Choose Retry Save.`
                : "Auto-save paused. Your changes are still on this screen. Choose Retry Save.",
            );
          }
          return null;
        }

        setFieldErrors({});
        serverStatusRef.current = header.status;
        setServerStatus(header.status);

        const hasNewerEdits = editRevision.current !== revision;
        setDirty(hasNewerEdits);
        setLastAutoSavedAt(new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }));
        setRecoverableDraft(null);
        try {
          window.localStorage.removeItem(draftStorageKey);
          window.localStorage.removeItem(`vc:draft:${clientId}:new`);
        } catch {}

        if (mode === "manual") {
          toast(hasNewerEdits ? "Earlier changes saved. Saving your latest edits next." : "Saved", "ok");
        }

        const resolvedId = (isNew ? data?.id : savedId) || null;
        if (isNew && data?.id) {
          setSavedId(data.id);
          if (data.quote_no && !header.quote_no.trim()) {
            setHeader((h) => (h.quote_no ? h : { ...h, quote_no: data.quote_no }));
          }
          // Update URL without unmounting the active editor so typing never loses focus.
          if (!hasNewerEdits) {
            try {
              window.history.replaceState(null, "", `/${slug}/console/quotations/${data.id}`);
            } catch {}
          }
        }
        return resolvedId;
      } catch {
        if (mode === "manual") {
          setSaveError("Could not confirm the save. Keep this page open and choose Retry Save when connected.");
          toast("Could not confirm the save. Your changes are still on this screen.", "err");
        } else {
          setSaveError("Auto-save paused. Keep this page open and choose Retry Save when connected.");
        }
        return null;
      } finally {
        saveInFlight.current = false;
        setSaving(false);
      }
    },
    [validateForm, savedId, buildPayload, header.status, header.quote_no, draftStorageKey, clientId, slug, toast],
  );

  // ---- Save ---------------------------------------------------------------
  const save = useCallback(async () => {
    await persistToServer("manual");
  }, [persistToServer]);

  const [lastAutoSavedAt, setLastAutoSavedAt] = useState<string | null>(null);

  // ---- Zero-loss Auto-save (new AND existing drafts, debounced 1.5s) ------
  useEffect(() => {
    if (!dirty || saving || saveError) return;
    if (!hasMeaningfulContent) return;
    const t = setTimeout(() => {
      void persistToServer("auto");
    }, 1500);
    return () => clearTimeout(t);
  }, [dirty, saving, saveError, hasMeaningfulContent, header, measured, unmeasured, persistToServer]);

  const goBack = useCallback(() => {
    // Esc is Tally's Ctrl+Q (quit without saving) — but silently discarding a
    // half-typed 20-line quotation would be unforgivable, so it always asks.
    if (dirty && !window.confirm("Discard unsaved changes?")) return;
    if (dirty) {
      try { window.localStorage.removeItem(draftStorageKey); } catch {}
    }
    router.push(`/${slug}/console/quotations`);
  }, [dirty, draftStorageKey, router, slug]);

  // ---- PgUp / PgDn: walk the list without returning to it -----------------
  //
  // THE point of this feature: in Tally you open a voucher, press PgDn, and you
  // are in the next one. Reviewing thirty quotations is thirty keystrokes, not
  // ninety navigations. The grid published the ordered id list it was showing
  // (see record-nav.ts); we read it once on mount and resolve neighbours
  // locally, so moving between records costs ONE request — the next record's.
  //
  // Read in an effect, not in a `useState` initialiser: sessionStorage does not
  // exist during SSR, and touching it there is an immediate crash.
  const [cursor, setCursor] = useState<RecordCursor | null>(null);
  useEffect(() => {
    setCursor(loadCursor(clientId, "quotations"));
  }, [clientId]);

  const nav = useMemo(
    // Page size is only used to caption "record 74 of 210"; navigation itself
    // does not depend on it. The cursor stores the page it came from.
    () => locate(cursor, savedId || "", 50),
    [cursor, savedId],
  );

  const goToRecord = useCallback(
    (id: string | null) => {
      if (!id) return;
      // The unsaved-changes prompt applies here exactly as it does to Esc —
      // paging to the next quotation is still leaving this one.
      if (dirty && !window.confirm("Discard unsaved changes?")) return;
      router.push(`/${slug}/console/quotations/${id}`);
    },
    [dirty, router, slug],
  );

  // ---- Alt+C: create a master from inside the form ------------------------
  //
  // The editor is the screen where this shortcut earns its keep, and it is also
  // the only screen with enough context to choose WHICH master: if the caret is
  // in the item grid the user means a product, otherwise a customer. Getting
  // that right is the difference between one keystroke and backing out of the
  // wrong dialog.
  const quickCreateFromContext = useCallback(() => {
    const active = document.activeElement as HTMLElement | null;
    const inItemGrid = !!active && !!gridRef.current?.contains(active);

    if (inItemGrid) {
      // Seed from the description cell the user is filling in.
      const rowEl = active?.closest("tr");
      const desc = rowEl?.querySelector<HTMLTextAreaElement>('[data-c="description"]');
      openQuickCreate("product", (desc?.value || "").trim(), (row) => {
        // Write the new product straight into the focused row so the user does
        // not have to retype what they just typed into the dialog.
        const idx = Number(rowEl?.getAttribute("data-r"));
        if (!Number.isFinite(idx)) return;
        setMeasured((rows) =>
          rows.map((r, i) =>
            i === idx
              ? {
                  ...r,
                  description: row.description || row.name || r.description,
                  code: r.code || row.name || "",
                  rate: r.rate || (row.price != null ? String(row.price) : ""),
                }
              : r,
          ),
        );
        markDirty();
      });
      return;
    }

    openQuickCreate("customer", header.customer_name.trim(), (row) => {
      // Fill the header from the new master. Blank fields only — never
      // overwrite something the user has already typed with master data.
      setHeader((h) => ({
        ...h,
        customer_name: row.name || h.customer_name,
        contact_no: h.contact_no || row.phone || "",
        email: h.email || row.email || "",
        address: h.address || row.address || "",
        // The FK link. `customer_name` still stays as the historical snapshot
        // printed on the PDF — see console-schemas.ts.
        customer_id: row.id || h.customer_id,
      }));
      markDirty();
    });
  }, [openQuickCreate, header.customer_name, markDirty]);

  // ---- PDF download --------------------------------------------------------
  // Auto-saves any pending changes first so clicking PDF immediately after
  // typing never nags the user to "save first".
  const downloadPdf = useCallback(async (includeCadOverride?: boolean) => {
    if (saveInFlight.current) {
      toast("Saving in progress — try downloading in a moment.", "info");
      return;
    }
    let targetId = savedId;
    if (dirty || !targetId) {
      targetId = await persistToServer("auto");
      if (!targetId) {
        toast("Save failed — please check highlighted details before downloading PDF.", "err");
        return;
      }
    }
    const cadFlag = includeCadOverride !== undefined ? includeCadOverride : includeCadInPdf;
    setDownloadingPdf(true);
    try {
      const params = new URLSearchParams();
      if (clientId) params.set("client_id", clientId);
      params.set("cad", cadFlag ? "1" : "0");

      const res = await fetch(`/api/console/quotations/${targetId}/pdf?${params.toString()}`, {
        credentials: "same-origin",
      });
      if (!res.ok) {
        let errMsg = "Could not generate PDF — please save changes first";
        try {
          const errData = await res.json();
          if (errData?.error) errMsg = errData.error;
        } catch (_) {}
        toast(errMsg, "err");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const cleanQuoteNo = (header.quote_no || targetId).replace(/[^A-Za-z0-9._-]/g, "_");
      a.download = `quotation_${cleanQuoteNo}${cadFlag ? "" : "_no_cad"}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast(cadFlag ? "Quotation PDF downloaded (with CAD)" : "Quotation PDF downloaded (without CAD)", "ok");
    } catch (e: any) {
      toast("Download failed: " + String(e?.message ?? e), "err");
    } finally {
      setDownloadingPdf(false);
    }
  }, [dirty, savedId, persistToServer, clientId, includeCadInPdf, header.quote_no, toast]);

  // ---- Email the quotation -------------------------------------------------
  // Sends the customer-facing PDF as an attachment via /api/send_email.
  const emailQuote = useCallback(async () => {
    if (emailInFlight.current) return;
    if (saveInFlight.current) {
      toast("Saving in progress — try emailing in a moment.", "info");
      return;
    }
    const to = header.email.trim();
    if (!to) {
      toast("Add a customer email first", "info");
      return;
    }
    let targetId = savedId;
    if (dirty || !targetId) {
      targetId = await persistToServer("auto");
      if (!targetId) {
        toast("Save failed — please check highlighted details before emailing.", "err");
        return;
      }
    }
    emailInFlight.current = true;
    setSendingEmail(true);
    try {
      const params = new URLSearchParams();
      if (clientId) params.set("client_id", clientId);
      params.set("cad", includeCadInPdf ? "1" : "0");
      const pdfRes = await fetch(`/api/console/quotations/${targetId}/pdf?${params.toString()}`, {
        credentials: "same-origin",
      });
      if (!pdfRes.ok) {
        toast("Could not generate PDF — save first?", "err");
        return;
      }
      const pdfBlob = await pdfRes.arrayBuffer();
      // Chunked base64: String.fromCharCode(...bytes) throws
      // "Maximum call stack size exceeded" past ~65k elements in V8. A
      // quotation with 30+ measured lines can easily exceed that, silently
      // breaking the Email button on exactly the big jobs.
      const bytes = new Uint8Array(pdfBlob);
      let binary = "";
      const chunk = 0x8000; // 32k chars per call, safely under every engine limit
      for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
      }
      const b64 = btoa(binary);
      const res = await fetch("/api/send_email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          to,
          subject: `Quotation ${header.quote_no || ""} from ${companyName}`,
          html: `<p>Dear ${header.customer_name || "Sir/Madam"},</p>` +
            `<p>Please find the quotation attached.</p>` +
            `<p>Regards,<br/>${companyName}</p>`,
          attachments: [
            {
              filename: `quotation_${header.quote_no || targetId}.pdf`,
              content: b64,
            },
          ],
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast(data?.error || "Email failed", "err");
        return;
      }
      toast(`Quotation emailed to ${to}`, "ok");
    } catch (e: any) {
      toast(String(e?.message ?? e), "err");
    } finally {
      emailInFlight.current = false;
      setSendingEmail(false);
    }
  }, [dirty, savedId, persistToServer, slug, clientId, includeCadInPdf, header.email, header.quote_no, header.customer_name, companyName, toast]);

  // ---- Share link & WhatsApp ----------------------------------------------
  const [sharing, setSharing] = useState(false);
  const shareQuote = useCallback(async (openWhatsApp = false) => {
    if (saveInFlight.current) {
      toast("Saving in progress — try sharing in a moment.", "info");
      return;
    }
    let targetId = savedId;
    if (dirty || !targetId) {
      targetId = await persistToServer("auto");
      if (!targetId) {
        toast("Save failed — please check highlighted details before sharing.", "err");
        return;
      }
    }
    setSharing(true);
    try {
      const res = await fetch(`/api/quotation/${targetId}/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-client-id": clientId },
        body: JSON.stringify({ client_id: clientId }),
      });
      const data = await res.json();
      if (!res.ok || !data.token) {
        toast(data.error || "Failed to generate share link", "err");
        return;
      }
      const cadParam = includeCadInPdf ? "" : "&cad=0";
      const shareUrl = `${window.location.origin}/quote/${targetId}?token=${data.token}${cadParam}`;
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(shareUrl);
      }
      toast("Share link copied to clipboard!", "ok");

      if (openWhatsApp) {
        const cadText = includeCadInPdf ? " and 2D CAD window elevation diagrams" : "";
        const text = `*QUOTATION — ${header.quote_no || "UPVC Quote"}*\n\nDear ${header.customer_name || "Customer"},\nPlease review your quotation${cadText} here:\n🔗 ${shareUrl}\n\nThank you,\n${companyName || clientId}`;
        const phone = (header.contact_no || "").replace(/[^0-9]/g, "");
        const waUrl = phone
          ? `https://wa.me/${phone.length === 10 ? "91" + phone : phone}?text=${encodeURIComponent(text)}`
          : `https://wa.me/?text=${encodeURIComponent(text)}`;
        window.open(waUrl, "_blank", "noopener,noreferrer");
      }
    } catch (e: any) {
      toast(String(e?.message ?? e), "err");
    } finally {
      setSharing(false);
    }
  }, [savedId, dirty, persistToServer, clientId, includeCadInPdf, header.quote_no, header.customer_name, header.contact_no, companyName, toast]);

  // ---- Wire into the shell's global key map -------------------------------
  useConsoleAction("save", save);
  useConsoleAction("back", goBack);
  useConsoleAction("insertRow", addMeasured);
  useConsoleAction("deleteRow", () => removeMeasured(focusedMeasured));
  useConsoleAction("export", downloadPdf);
  useConsoleAction("duplicate", () => void duplicate());
  useConsoleAction("quickCreate", quickCreateFromContext);
  // PgUp/PgDn = previous/next QUOTATION. Registered as null when there is no
  // rail (a deep link, or a brand-new unsaved quotation) so the shell does
  // nothing rather than pretending — see the "declared but unused" lesson.
  useConsoleAction("prevRecord", nav.prevId ? () => goToRecord(nav.prevId) : null);
  useConsoleAction("nextRecord", nav.nextId ? () => goToRecord(nav.nextId) : null);

  // ---- Duplicate (Tally's Alt+2) ------------------------------------------
  // Clones this quotation as a fresh draft, then navigates to the new row so
  // the edit never lands on the original.
  const duplicate = useCallback(async () => {
    const sourceId = savedId;
    if (!sourceId) {
      toast("Save the quotation first, then duplicate", "info");
      return;
    }
    try {
      const res = await fetch(`/${slug}/console/quotations/${sourceId}/duplicate`, {
        method: "POST",
        credentials: "same-origin",
      });
      const data = await res.json();
      if (!res.ok) {
        toast(data?.error || "Could not duplicate", "err");
        return;
      }
      toast("Duplicated as new draft — edit the number, then save", "ok");
      router.push(`/${slug}/console/quotations/${data.id}`);
    } catch (e: any) {
      toast(String(e?.message ?? e), "err");
    }
  }, [savedId, slug, router, toast]);

  useConsoleStatus({
    busy: saving,
    dirty,
    count:
      `${measured.length} measured · ${unmeasured.length} other` +
      (nav.index >= 0 ? ` · record ${nav.position} of ${nav.total}` : "") +
      (saveError ? " · save needs attention" : dirty ? " · unsaved" : lastAutoSavedAt ? ` · saved ${lastAutoSavedAt}` : ""),
    total: formatMoney(totals.grandTotal),
    hints: [
      { keys: "Ctrl+S", label: "Save" },
      { keys: "Alt+I", label: "Add row" },
      { keys: "Alt+X", label: "Delete row" },
      { keys: "Alt+C", label: "New master" },
      { keys: "Ctrl+/", label: "Calculator" },
      ...(nav.index >= 0
        ? [{ keys: "PgUp/PgDn", label: "Prev/next quote" }]
        : []),
      { keys: "Esc", label: "Back" },
    ],
  });

  /**
   * Spreadsheet keyboard model inside the item grid.
   *
   * Enter moves DOWN the same column rather than submitting, because entering a
   * quotation means filling one column at a time (all the widths, then all the
   * heights). On the last row Enter appends a new one — so a whole quotation is
   * typed without ever reaching for the mouse.
   */
  const onGridKeyDown = useCallback(
    (e: React.KeyboardEvent, rowIndex: number, colName: string) => {
      // In the description textarea, let Enter insert a newline naturally — do
      // NOT preventDefault or we break multiline descriptions. Arrow keys still
      // navigate between rows, and Shift+Enter also works for newlines.
      if (e.key === "Enter" && colName === "description") {
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        if (rowIndex === measured.length - 1) {
          addMeasured();
          return;
        }
        // The description column is a textarea, not an input — broaden the
        // selector so arrow/Enter navigation from description lands on the
        // next row's description textarea (or any other cell) correctly.
        const el = gridRef.current?.querySelector<HTMLElement>(
          `tr[data-r="${rowIndex + 1}"] [data-c="${colName}"]`,
        );
        el?.focus();
        if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
          el.select();
        }
        setFocusedMeasured(rowIndex + 1);
      } else if (e.key === "ArrowDown" && rowIndex < measured.length - 1) {
        e.preventDefault();
        const el = gridRef.current?.querySelector<HTMLElement>(
          `tr[data-r="${rowIndex + 1}"] [data-c="${colName}"]`,
        );
        el?.focus();
        setFocusedMeasured(rowIndex + 1);
      } else if (e.key === "ArrowUp" && rowIndex > 0) {
        e.preventDefault();
        const el = gridRef.current?.querySelector<HTMLElement>(
          `tr[data-r="${rowIndex - 1}"] [data-c="${colName}"]`,
        );
        el?.focus();
        setFocusedMeasured(rowIndex - 1);
      }
    },
    [measured.length, addMeasured],
  );

  return (
    <div className="vc-split">
      {/* ================= LEFT: entry ================= */}
      <div className="vc-split-left">
        <div className="vc-card">
          <div className="vc-card-head vc-card-head-editor">
            <div className="vc-card-head-left">
              <button type="button" className="vc-btn vc-btn-sm" onClick={goBack}>
                <ArrowLeft size={12} /> Back
              </button>
              <span className="vc-card-title">
                {savedId ? "Edit Quotation" : "New Quotation"}
              </span>

              {/* The PgUp/PgDn rail, made visible. The keyboard is the fast path,
                  but a user who does not yet know the shortcut needs to see that
                  stepping through records is possible at all — and the caption is
                  where they learn the key. */}
              {nav.index >= 0 && (
                <div className="vc-recnav">
                  <button
                    type="button"
                    className="vc-icon-btn"
                    onClick={() => goToRecord(nav.prevId)}
                    disabled={!nav.prevId}
                    title={
                      nav.prevId
                        ? "Previous quotation (PgUp)"
                        : nav.atPageStart
                          ? "Start of this page — go back to the list for earlier records"
                          : "First record"
                    }
                  >
                    <ChevronLeft size={12} />
                  </button>
                  <span className="vc-recnav-label">
                    {nav.position} / {nav.total}
                  </span>
                  <button
                    type="button"
                    className="vc-icon-btn"
                    onClick={() => goToRecord(nav.nextId)}
                    disabled={!nav.nextId}
                    title={
                      nav.nextId
                        ? "Next quotation (PgDn)"
                        : nav.atPageEnd
                          ? "End of this page — go back to the list for more"
                          : "Last record"
                    }
                  >
                    <ChevronRight size={12} />
                  </button>
                </div>
              )}
            </div>

            <div className="vc-card-actions">
              {savedId && (
                <button
                  type="button"
                  className="vc-btn vc-btn-sm"
                  onClick={() => void duplicate()}
                  title="Duplicate as new draft (Alt+D)"
                >
                  <FileText size={12} /> Duplicate <span className="vc-kbd">Alt D</span>
                </button>
              )}
              {savedId && (
                <button
                  type="button"
                  className="vc-btn vc-btn-sm"
                  onClick={() =>
                    window.open(
                      `/upvc/3d-viewer?fromQuotation=${savedId}`,
                      "_blank",
                      "noopener,noreferrer",
                    )
                  }
                  title="Open the measured opening as a 3D model"
                >
                  <Cuboid size={12} /> 3D
                </button>
              )}
              <button
                type="button"
                className="vc-btn vc-btn-sm"
                onClick={() => window.print()}
                title="Print preview (Ctrl+P)"
              >
                <Printer size={12} /> Print <span className="vc-kbd">Ctrl P</span>
              </button>
              <button
                type="button"
                className="vc-btn vc-btn-sm"
                onClick={() => void emailQuote()}
                disabled={sendingEmail}
                title="Email the saved quotation as a PDF"
              >
                <Mail size={12} /> Email
              </button>
              <button
                type="button"
                className="vc-btn vc-btn-sm"
                onClick={() => void shareQuote(false)}
                disabled={sharing}
                title="Copy customer confirmation & CAD link"
              >
                <Share2 size={12} /> {sharing ? "Sharing..." : "Share Link"}
              </button>
              <button
                type="button"
                className="vc-btn vc-btn-sm"
                onClick={() => void shareQuote(true)}
                disabled={sharing}
                title="Share quotation & CAD elevation diagrams on WhatsApp"
                style={{ color: "#16a34a" }}
              >
                <WhatsAppIcon size={13} /> WhatsApp
              </button>
              <button
                type="button"
                className={`vc-btn vc-btn-sm ${includeCadInPdf ? "vc-btn-active" : ""}`}
                onClick={() => {
                  const next = !includeCadInPdf;
                  setIncludeCadInPdf(next);
                  toast(next ? "2D CAD diagrams will be included in PDF" : "2D CAD diagrams excluded from PDF", "info");
                }}
                title={includeCadInPdf ? "2D CAD drawings included in PDF. Click to hide/exclude from PDF." : "CAD drawings excluded from PDF. Click to include."}
                style={
                  includeCadInPdf
                    ? { borderColor: "var(--vc-accent, #c97a2b)", color: "var(--vc-accent, #c97a2b)", fontWeight: 600 }
                    : undefined
                }
              >
                <Compass size={12} />
                <span>CAD: {includeCadInPdf ? "On" : "Off"}</span>
              </button>
              <button
                type="button"
                className="vc-btn vc-btn-sm"
                onClick={() => void downloadPdf()}
                disabled={downloadingPdf}
                title="Download as PDF (Ctrl+E)"
              >
                {downloadingPdf ? <span className="vc-spinner" /> : <Download size={12} />} PDF{" "}
                <span className="vc-kbd">Ctrl E</span>
              </button>
              <button
                type="button"
                className="vc-btn vc-btn-sm vc-btn-primary"
                onClick={() => void save()}
                disabled={saving}
                title="Save quotation (Ctrl+S)"
              >
                {saving ? <span className="vc-spinner" /> : <Save size={12} />} Save{" "}
                <span className="vc-kbd">Ctrl S</span>
              </button>
            </div>
          </div>

          {recoverableDraft && (
            <div role="status" style={{ padding: "10px 16px", background: "#eff6ff", color: "#1e3a8a", display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap", borderBottom: "1px solid #bfdbfe" }}>
              <span>
                Unsaved local backup found{recoverableDraft.savedAt ? ` (${recoverableDraft.savedAt})` : ""}. Restore your previous work?
              </span>
              <button
                type="button"
                className="vc-btn vc-btn-sm vc-btn-primary"
                onClick={() => {
                  setHeader(recoverableDraft.header);
                  setMeasured(recoverableDraft.measured);
                  setUnmeasured(recoverableDraft.unmeasured);
                  setRecoverableDraft(null);
                  markDirty();
                }}
              >
                Restore Draft
              </button>
              <button
                type="button"
                className="vc-btn vc-btn-sm"
                onClick={() => {
                  setRecoverableDraft(null);
                  try { window.localStorage.removeItem(draftStorageKey); } catch {}
                }}
              >
                Discard
              </button>
            </div>
          )}
          {saveError && (
            <div role="alert" style={{ padding: "12px 16px", background: "#fff7ed", color: "#9a3412", display: "flex", gap: "12px", alignItems: "center", flexWrap: "wrap" }}>
              <span>{saveError}</span>
              <button type="button" className="vc-btn vc-btn-sm" disabled={saving} onClick={() => void save()}>Retry Save</button>
            </div>
          )}
          {sendingEmail && <div role="status" style={{ padding: "8px 16px" }}>Sending quotation email…</div>}
          {/* Header: 3 columns, everything visible. No wizard, no accordion. */}
          <div className="vc-hdr-grid">
            <div className="vc-field vc-span-2">
              <label className="vc-label">
                Customer <span className="vc-req">*</span>
                {/* Alt+C is the whole point of this affordance: the user is
                    already typing a name that is not on file, and this saves
                    them abandoning the quotation to go and create it. */}
                <button
                  type="button"
                  className="vc-inline-add"
                  onClick={quickCreateFromContext}
                  title="Add this customer to the master (Alt+C)"
                >
                  <UserPlus size={11} /> Add <span className="vc-kbd">Alt C</span>
                </button>
              </label>
              <input
                className={"vc-input" + (fieldErrors.customer_name ? " vc-invalid" : "")}
                value={header.customer_name}
                onChange={(e) => setHeaderField("customer_name", e.target.value)}
                placeholder="Customer name"
                // Not arithmetic — keep Ctrl+/ out of a name field.
                data-calc="off"
                autoFocus
              />
              {fieldErrors.customer_name && (
                <span className="vc-err">{fieldErrors.customer_name}</span>
              )}
            </div>

            <div className="vc-field">
              <label className="vc-label">Quote No</label>
              <input
                className={"vc-input" + (fieldErrors.quote_no ? " vc-invalid" : "")}
                value={header.quote_no}
                onChange={(e) => setHeaderField("quote_no", e.target.value)}
                placeholder="Auto on save / manual"
              />
              {fieldErrors.quote_no && (
                <span className="vc-err">{fieldErrors.quote_no}</span>
              )}
            </div>

            <div className="vc-field">
              <label className="vc-label">Phone</label>
              <input
                type="tel"
                className={"vc-input" + (fieldErrors.contact_no ? " vc-invalid" : "")}
                value={header.contact_no}
                maxLength={16}
                placeholder="10-digit mobile"
                onChange={(e) => {
                  const cleaned = sanitizePhoneInput(e.target.value);
                  setHeaderField("contact_no", cleaned);
                  if (fieldErrors.contact_no) {
                    const err = validatePhone(cleaned);
                    setFieldErrors((f) => ({ ...f, contact_no: err || "" }));
                  }
                }}
                onBlur={(e) => {
                  const err = validatePhone(e.target.value);
                  setFieldErrors((f) => ({ ...f, contact_no: err || "" }));
                }}
                inputMode="tel"
              />
              {fieldErrors.contact_no && (
                <span className="vc-err">{fieldErrors.contact_no}</span>
              )}
            </div>

            <div className="vc-field">
              <label className="vc-label">Email</label>
              <input
                type="email"
                className={"vc-input" + (fieldErrors.email ? " vc-invalid" : "")}
                value={header.email}
                placeholder="name@domain.com"
                maxLength={100}
                onChange={(e) => {
                  setHeaderField("email", e.target.value);
                  if (fieldErrors.email) {
                    const err = validateEmail(e.target.value);
                    setFieldErrors((f) => ({ ...f, email: err || "" }));
                  }
                }}
                onBlur={(e) => {
                  const err = validateEmail(e.target.value);
                  setFieldErrors((f) => ({ ...f, email: err || "" }));
                }}
                inputMode="email"
              />
              {fieldErrors.email && (
                <span className="vc-err">{fieldErrors.email}</span>
              )}
            </div>

            <div className="vc-field">
              <label className="vc-label">Date</label>
              <input
                type="date"
                className="vc-input"
                value={toDateInputValue(header.date)}
                onChange={(e) => setHeaderField("date", e.target.value)}
              />
            </div>

            <div className="vc-field vc-span-2">
              <label className="vc-label">Address</label>
              <input
                className={"vc-input" + (fieldErrors.address ? " vc-invalid" : "")}
                value={header.address}
                onChange={(e) => setHeaderField("address", e.target.value)}
              />
              {fieldErrors.address && (
                <span className="vc-err">{fieldErrors.address}</span>
              )}
            </div>

            <div className="vc-field">
              <label className="vc-label">Status</label>
              <select
                className={"vc-select" + (fieldErrors.status ? " vc-invalid" : "")}
                value={header.status}
                onChange={(e) => setHeaderField("status", e.target.value)}
              >
                {QUOTATION_STATUSES.map((s) => {
                  const allowed = !savedId || isAllowedStatusChoice(serverStatus, s);
                  return (
                    <option key={s} value={s} disabled={!allowed}>
                      {s.charAt(0).toUpperCase() + s.slice(1)}
                    </option>
                  );
                })}
              </select>
              {fieldErrors.status && (
                <span className="vc-err">{fieldErrors.status}</span>
              )}
            </div>

            <div className="vc-field">
              <label className="vc-label">Reference</label>
              <input
                className="vc-input"
                value={header.reference}
                onChange={(e) => setHeaderField("reference", e.target.value)}
              />
            </div>

            <div className="vc-field">
              <label className="vc-label">Supplier</label>
              <input
                className="vc-input"
                value={header.supplier_company}
                onChange={(e) => setHeaderField("supplier_company", e.target.value)}
              />
            </div>

            <div className="vc-field">
              <label className="vc-label">Transport (Rs.)</label>
              <input
                className={"vc-input vc-num" + (fieldErrors.transport_cost ? " vc-invalid" : "")}
                value={header.transport_cost}
                onChange={(e) => setHeaderField("transport_cost", sanitizeNumericInput(e.target.value, true))}
                inputMode="decimal"
                // Names the field in the calculator's header so the popover
                // says what it will write into.
                data-calc-label="Transport"
              />
              {fieldErrors.transport_cost && (
                <span className="vc-err">{fieldErrors.transport_cost}</span>
              )}
            </div>
          </div>
        </div>

        {/* ---- Measured items ---- */}
        <div className="vc-card">
          <div className="vc-card-head">
            <span className="vc-card-title">Measured Items</span>
            <div style={{ flex: 1 }} />
            <button
              type="button"
              className={`vc-btn vc-btn-sm ${autoExpandDescription ? "vc-btn-active" : ""}`}
              style={{
                fontSize: 11,
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                marginRight: 6,
                ...(autoExpandDescription ? { borderColor: "var(--vc-accent, #c97a2b)", color: "var(--vc-accent, #c97a2b)" } : {}),
              }}
              onClick={() => {
                const next = !autoExpandDescription;
                setAutoExpandDescription(next);
                toast(next ? "Auto-expand item description enabled" : "Auto-expand disabled (fixed height)", "info");
              }}
              title="Toggle auto-expanding description boxes as you type (can also be changed in Display Settings)"
            >
              <ChevronsUpDown size={12} /> Auto-expand: {autoExpandDescription ? "On" : "Off"}
            </button>
            <button
              type="button"
              className={`vc-btn vc-btn-sm ${showElevationPreview ? "vc-btn-primary" : ""}`}
              style={{ fontSize: 11, display: "inline-flex", alignItems: "center", gap: 4, marginRight: 6 }}
              onClick={() => setShowElevationPreview((prev) => !prev)}
              title="Toggle live 2D CAD window elevation preview for active row"
            >
              <Compass size={12} /> {showElevationPreview ? "Hide 2D CAD" : "Show 2D CAD"}
            </button>
            <button type="button" className="vc-btn vc-btn-sm" onClick={addMeasured}>
              <Plus size={12} /> Add row <span className="vc-kbd">Alt I</span>
            </button>
          </div>
          {fieldErrors.measured && (
            <div className="vc-err" style={{ padding: "6px 14px" }}>{fieldErrors.measured}</div>
          )}
          <div style={{ overflowX: "auto" }}>
            <table className="vc-item-grid">
              <thead>
                <tr>
                  <th className="vc-row-num">#</th>
                  <th style={{ width: 70 }}>Code</th>
                  <th style={{ minWidth: 130 }}>Description</th>
                  <th style={{ width: 76 }}>W (mm)</th>
                  <th style={{ width: 76 }}>H (mm)</th>
                  <th style={{ width: 52 }}>Qty</th>
                  <th style={{ width: 66 }}>Sqft</th>
                  <th style={{ width: 78 }}>Rate</th>
                  <th style={{ width: 92 }}>Amount</th>
                  <th className="vc-row-del" />
                </tr>
              </thead>
              <tbody ref={gridRef}>
                {measured.map((row, i) => {
                  // Same functions the server and the PDF use. No local formula.
                  const lineSqft = measuredLineSqft({
                    width: row.width,
                    height: row.height,
                    units: row.units,
                  });
                  const lineTotal = measuredLineTotal({
                    width: row.width,
                    height: row.height,
                    units: row.units,
                    rate: row.rate,
                  });
                  return (
                    <tr
                      key={row.key}
                      data-r={i}
                      className={i === focusedMeasured ? "vc-row-focus" : ""}
                    >
                      <td className="vc-row-num">{i + 1}</td>
                      <td>
                        <input
                          className="vc-cell-input"
                          data-c="code"
                          value={row.code}
                          onFocus={() => setFocusedMeasured(i)}
                          onChange={(e) => updateMeasured(i, "code", e.target.value)}
                          onKeyDown={(e) => onGridKeyDown(e, i, "code")}
                        />
                      </td>
                      <td>
                        <AutoExpandingTextarea
                          className={"vc-cell-input" + (fieldErrors[`measured_items.${i}.description`] ? " vc-invalid" : "")}
                          data-c="description"
                          value={row.description}
                          autoExpand={autoExpandDescription}
                          onFocus={() => setFocusedMeasured(i)}
                          onChange={(e) => updateMeasured(i, "description", e.target.value)}
                          onKeyDown={(e) => onGridKeyDown(e, i, "description")}
                        />
                        {fieldErrors[`measured_items.${i}.description`] && (
                          <div className="vc-err" style={{ fontSize: 10 }}>{fieldErrors[`measured_items.${i}.description`]}</div>
                        )}
                      </td>
                      <td>
                        <input
                          className="vc-cell-input vc-num"
                          data-c="width"
                          inputMode="numeric"
                          value={row.width}
                          onFocus={() => setFocusedMeasured(i)}
                          onChange={(e) => updateMeasured(i, "width", sanitizeNumericInput(e.target.value, false))}
                          onKeyDown={(e) => onGridKeyDown(e, i, "width")}
                        />
                      </td>
                      <td>
                        <input
                          className="vc-cell-input vc-num"
                          data-c="height"
                          inputMode="numeric"
                          value={row.height}
                          onFocus={() => setFocusedMeasured(i)}
                          onChange={(e) => updateMeasured(i, "height", sanitizeNumericInput(e.target.value, false))}
                          onKeyDown={(e) => onGridKeyDown(e, i, "height")}
                        />
                      </td>
                      <td>
                        <input
                          className="vc-cell-input vc-num"
                          data-c="units"
                          inputMode="numeric"
                          value={row.units}
                          onFocus={() => setFocusedMeasured(i)}
                          onChange={(e) => updateMeasured(i, "units", sanitizeNumericInput(e.target.value, false))}
                          onKeyDown={(e) => onGridKeyDown(e, i, "units")}
                        />
                      </td>
                      {/* Computed, read-only. Rendering these as inputs would
                          imply the user can set an amount — they cannot, and the
                          server would ignore it anyway. */}
                      <td className="vc-cell-calc">{formatSqft(lineSqft)}</td>
                      <td>
                        <input
                          className="vc-cell-input vc-num"
                          data-c="rate"
                          data-calc-label={`Rate, row ${i + 1}`}
                          inputMode="decimal"
                          value={row.rate}
                          onFocus={() => setFocusedMeasured(i)}
                          onChange={(e) => updateMeasured(i, "rate", sanitizeNumericInput(e.target.value, true))}
                          onKeyDown={(e) => onGridKeyDown(e, i, "rate")}
                        />
                      </td>
                      <td className="vc-cell-calc vc-amt">{formatAmount(lineTotal)}</td>
                      <td className="vc-row-del">
                        <button
                          type="button"
                          className="vc-icon-btn"
                          onClick={() => removeMeasured(i)}
                          title="Delete row (Alt+X)"
                        >
                          <Trash2 size={12} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Live 2D CAD Elevation Preview for Focused/Active Row */}
          {showElevationPreview && measured[focusedMeasured] && (
            <div
              style={{
                marginTop: 10,
                padding: "10px 14px",
                background: "#f8fafc",
                border: "1px solid #e2e8f0",
                borderRadius: 6,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 16,
              }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
                  <span
                    style={{
                      fontSize: 10,
                      fontWeight: 700,
                      textTransform: "uppercase",
                      letterSpacing: "0.05em",
                      color: "#C44A10",
                      background: "#FFF3E6",
                      padding: "2px 6px",
                      borderRadius: 4,
                    }}
                  >
                    Row {focusedMeasured + 1} CAD Elevation
                  </span>
                  <span style={{ fontSize: 12, fontWeight: 700, color: "#1a202c" }}>
                    {getWindowElevationTitle(
                      detectWindowElevationType(
                        measured[focusedMeasured].description || measured[focusedMeasured].code,
                      ),
                      focusedMeasured + 1,
                    )}
                  </span>
                </div>
                <div style={{ fontSize: 11, color: "#4a5568", marginBottom: 2 }}>
                  Dimensions: <b>{measured[focusedMeasured].width || 0} × {measured[focusedMeasured].height || 0} mm</b> · Area:{" "}
                  <b>
                    {formatSqft(
                      measuredLineSqft({
                        width: measured[focusedMeasured].width,
                        height: measured[focusedMeasured].height,
                        units: measured[focusedMeasured].units,
                      }),
                    )}{" "}
                    sqft
                  </b>{" "}
                  · Qty: <b>{measured[focusedMeasured].units || 1}</b>
                </div>
                <div style={{ fontSize: 10, color: "#718096" }}>
                  Live architectural elevation with CAD dimension witness lines. Updates as you type width, height & description.
                </div>
              </div>
              <div
                style={{
                  background: "#ffffff",
                  border: "1px solid #e2e8f0",
                  borderRadius: 6,
                  padding: 4,
                  display: "flex",
                  justifyContent: "center",
                  boxShadow: "0 1px 3px rgba(0,0,0,0.05)",
                }}
              >
                <WindowElevationSvg
                  widthMm={Number(measured[focusedMeasured].width) || 1000}
                  heightMm={Number(measured[focusedMeasured].height) || 1000}
                  description={measured[focusedMeasured].description || measured[focusedMeasured].code}
                  itemIndex={focusedMeasured + 1}
                  targetWidth={200}
                  targetHeight={210}
                />
              </div>
            </div>
          )}
        </div>

        {/* ---- Unmeasured items ---- */}
        <div className="vc-card">
          <div className="vc-card-head">
            <span className="vc-card-title">Other Items (per unit)</span>
            <div style={{ flex: 1 }} />
            <button type="button" className="vc-btn vc-btn-sm" onClick={addUnmeasured}>
              <Plus size={12} /> Add
            </button>
          </div>
          {fieldErrors.unmeasured && (
            <div className="vc-err" style={{ padding: "6px 14px" }}>{fieldErrors.unmeasured}</div>
          )}
          {unmeasured.length === 0 ? (
            <div style={{ padding: 12, fontSize: 12, color: "#8a94a1" }}>
              Hardware, mesh, labour and anything not priced by area.
            </div>
          ) : (
            <table className="vc-item-grid">
              <thead>
                <tr>
                  <th className="vc-row-num">#</th>
                  <th>Description</th>
                  <th style={{ width: 60 }}>Qty</th>
                  <th style={{ width: 88 }}>Rate</th>
                  <th style={{ width: 100 }}>Amount</th>
                  <th className="vc-row-del" />
                </tr>
              </thead>
              <tbody>
                {unmeasured.map((row, i) => (
                  <tr key={row.key}>
                    <td className="vc-row-num">{i + 1}</td>
                    <td>
                      <input
                        className={"vc-cell-input" + (fieldErrors[`unmeasured_items.${i}.description`] ? " vc-invalid" : "")}
                        value={row.description}
                        onChange={(e) => updateUnmeasured(i, "description", e.target.value)}
                      />
                      {fieldErrors[`unmeasured_items.${i}.description`] && (
                        <div className="vc-err" style={{ fontSize: 10 }}>{fieldErrors[`unmeasured_items.${i}.description`]}</div>
                      )}
                    </td>
                    <td>
                      <input
                        className="vc-cell-input vc-num"
                        inputMode="numeric"
                        value={row.units}
                        onChange={(e) => updateUnmeasured(i, "units", sanitizeNumericInput(e.target.value, false))}
                      />
                    </td>
                    <td>
                      <input
                        className="vc-cell-input vc-num"
                        inputMode="decimal"
                        value={row.rate}
                        onChange={(e) => updateUnmeasured(i, "rate", sanitizeNumericInput(e.target.value, true))}
                      />
                    </td>
                    <td className="vc-cell-calc vc-amt">
                      {formatAmount(unmeasuredLineTotal({ units: row.units, rate: row.rate }))}
                    </td>
                    <td className="vc-row-del">
                      <button
                        type="button"
                        className="vc-icon-btn"
                        onClick={() => removeUnmeasured(i)}
                      >
                        <Trash2 size={12} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {/* Running totals — always visible, never "at the end". */}
          <div className="vc-totals">
            <div className="vc-total-item">
              <span className="vc-total-label">Subtotal</span>
              <span className="vc-total-value">{formatAmount(totals.subtotal)}</span>
            </div>
            <div className="vc-total-item">
              <span className="vc-total-label">Discount (Rs.)</span>
              <input
                className="vc-input vc-num"
                style={{ width: 62, height: 22, fontSize: 12 }}
                placeholder="0.00"
                value={header.discount_amount}
                onChange={(e) => setHeaderField("discount_amount", sanitizeNumericInput(e.target.value, true))}
                inputMode="decimal"
                data-calc-label="Discount"
              />
            </div>
            <div className="vc-total-item">
              <span className="vc-total-label">Transport (Rs.)</span>
              <input
                className="vc-input vc-num"
                style={{ width: 62, height: 22, fontSize: 12 }}
                placeholder="0.00"
                value={header.transport_cost}
                onChange={(e) => setHeaderField("transport_cost", sanitizeNumericInput(e.target.value, true))}
                inputMode="decimal"
                data-calc-label="Transport"
              />
            </div>
            <div className="vc-total-item">
              <span className="vc-total-label">
                <label style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <input
                    type="checkbox"
                    checked={header.include_gst}
                    onChange={(e) => setHeaderField("include_gst", e.target.checked)}
                  />
                  GST
                </label>
              </span>
              <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <input
                  className="vc-input vc-num"
                  style={{ width: 44, height: 22, fontSize: 12 }}
                  value={header.gst_percentage}
                  onChange={(e) => setHeaderField("gst_percentage", sanitizeNumericInput(e.target.value, true))}
                  disabled={!header.include_gst}
                  inputMode="decimal"
                  data-calc="off"
                />
                <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  <input
                    type="checkbox"
                    checked={header.is_interstate}
                    onChange={(e) => setHeaderField("is_interstate", e.target.checked)}
                    disabled={!header.include_gst}
                    title="Inter-state sale: IGST instead of CGST + SGST"
                  />
                  <span style={{ fontSize: 11 }}>IGST</span>
                </span>
                <span className="vc-total-value">{formatAmount(totals.gstAmount)}</span>
              </span>
            </div>
            <div className="vc-total-item">
              <span className="vc-total-label">Grand Total</span>
              <span className="vc-total-value" style={{ fontWeight: 800 }}>{formatMoney(totals.grandTotal)}</span>
            </div>
            <div className="vc-total-item" style={{ borderLeft: "1px solid #cbd5e0", paddingLeft: 8 }}>
              <span className="vc-total-label" style={{ color: "#2E7D32", fontWeight: 700 }}>Advance (Rs.)</span>
              <input
                className={"vc-input vc-num" + (fieldErrors.advance_paid ? " vc-invalid" : "")}
                style={{ width: 75, height: 22, fontSize: 12, borderColor: "#81C784", color: "#2E7D32", fontWeight: 700 }}
                placeholder="0.00"
                value={header.advance_paid}
                onChange={(e) => setHeaderField("advance_paid", sanitizeNumericInput(e.target.value, true))}
                inputMode="decimal"
                data-calc-label="Advance Paid"
              />
            </div>
            <div style={{ flex: 1 }} />
            <div className="vc-total-item vc-total-grand" style={{ background: "#fff7ed", borderColor: "#fdba74", padding: "3px 9px", borderRadius: 4 }}>
              <span className="vc-total-label" style={{ color: "#c2410c", fontWeight: 700 }}>Balance Due</span>
              <span className="vc-total-value" style={{ color: "#c2410c", fontWeight: 800, fontSize: 14 }}>{formatMoney(totals.balanceDue)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* ================= RIGHT: live preview ================= */}
      <div className="vc-split-right">
        <LivePreview
          header={header}
          measured={measured}
          unmeasured={unmeasured}
          totals={totals}
          companyName={companyName}
          companyAddress={companyAddress}
          companyContact={companyContact}
          gstNumber={gstNumber}
          focusedIndex={focusedMeasured}
          includeCad={includeCadInPdf}
          onToggleIncludeCad={setIncludeCadInPdf}
        />
      </div>
    </div>
  );
}
