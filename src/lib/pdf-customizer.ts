/**
 * Tenant-safe quotation PDF layout settings.
 *
 * This module deliberately contains data only. The PDF renderer and the
 * console customizer both consume the same normalized shape, so a saved
 * template cannot smuggle arbitrary drawing instructions or executable code
 * into a server-side PDF request.
 */

export const PDF_LAYOUT_CONFIG_KEY = "quotation_pdf_layout_v1";

export const STANDARD_MEASURED_COLUMNS = [
  "serial",
  "code",
  "description",
  "width",
  "height",
  "units",
  "glass",
  "sft",
  "totalSft",
  "rate",
  "total",
] as const;

export const KPR_MEASURED_COLUMNS = [
  "serial",
  "description",
  "width",
  "height",
  "units",
  "glass",
  "sft",
  "rate",
  "total",
] as const;

export const UNMEASURED_COLUMNS = [
  "serial",
  "description",
  "units",
  "rate",
  "total",
] as const;

/** Non-line-item columns use the same bounded weight model as the tables. */
export const CUSTOMER_DETAIL_COLUMNS = ["name", "reference", "address", "contact"] as const;
export const BANK_TERMS_COLUMNS = ["bank", "terms"] as const;
export const TOTAL_COLUMNS = ["leftLabel", "leftValue", "rightLabel", "rightValue"] as const;

export type StandardMeasuredColumn = (typeof STANDARD_MEASURED_COLUMNS)[number];
export type KprMeasuredColumn = (typeof KPR_MEASURED_COLUMNS)[number];
export type UnmeasuredColumn = (typeof UNMEASURED_COLUMNS)[number];
export type CustomerDetailColumn = (typeof CUSTOMER_DETAIL_COLUMNS)[number];
export type BankTermsColumn = (typeof BANK_TERMS_COLUMNS)[number];
export type TotalColumn = (typeof TOTAL_COLUMNS)[number];

export interface PdfLayoutSections {
  customerDetails: boolean;
  bankTerms: boolean;
  signatures: boolean;
  cad: boolean;
  bom: boolean;
  glassSchedule: boolean;
  cuttingSummary: boolean;
}

export interface PdfLayoutColors {
  headerBand: string;
  tableHead: string;
  totalsBg: string;
  ink: string;
  muted: string;
  line: string;
}

export interface PdfLayout {
  page: {
    margin: number;
  };
  header: {
    bandHeight: number;
    logoHeight: number;
  };
  typography: {
    sectionSize: number;
    tableHeaderSize: number;
    tableBodySize: number;
    cellPadding: number;
    lineSpacing: number;
  };
  table: {
    borderWidth: number;
    headerHeight: number;
    /** Minimum data-row height in points; wrapping can still make a row taller. */
    rowMinHeight: number;
    /** Minimum height for customer, totals, bank/terms, and signature fields. */
    fieldMinHeight: number;
  };
  columns: {
    measuredStandard: Record<StandardMeasuredColumn, number>;
    measuredKpr: Record<KprMeasuredColumn, number>;
    unmeasured: Record<UnmeasuredColumn, number>;
    customerDetails: Record<CustomerDetailColumn, number>;
    bankTerms: Record<BankTermsColumn, number>;
    totals: Record<TotalColumn, number>;
  };
  sections: PdfLayoutSections;
  colors: PdfLayoutColors;
}

const DEFAULT_STANDARD_WEIGHTS: Record<StandardMeasuredColumn, number> = {
  serial: 1,
  code: 1.5,
  description: 4.2,
  width: 1.3,
  height: 1.3,
  units: 1.1,
  glass: 4,
  sft: 1.3,
  totalSft: 1.3,
  rate: 2,
  total: 2.4,
};

const DEFAULT_KPR_WEIGHTS: Record<KprMeasuredColumn, number> = {
  serial: 1,
  description: 4.2,
  width: 1.3,
  height: 1.3,
  units: 1.1,
  glass: 4.2,
  sft: 1.3,
  rate: 2,
  total: 2.4,
};

const DEFAULT_UNMEASURED_WEIGHTS: Record<UnmeasuredColumn, number> = {
  serial: 1,
  description: 6,
  units: 1.5,
  rate: 2.5,
  total: 2.5,
};

const DEFAULT_CUSTOMER_DETAIL_WEIGHTS: Record<CustomerDetailColumn, number> = {
  name: 1.2,
  reference: 1,
  address: 1.5,
  contact: 1.1,
};

const DEFAULT_BANK_TERMS_WEIGHTS: Record<BankTermsColumn, number> = {
  bank: 1,
  terms: 1,
};

const DEFAULT_TOTAL_WEIGHTS: Record<TotalColumn, number> = {
  leftLabel: 1.1,
  leftValue: 1,
  rightLabel: 1.4,
  rightValue: 1.1,
};

export const DEFAULT_PDF_LAYOUT: PdfLayout = {
  page: { margin: 30 },
  header: { bandHeight: 56, logoHeight: 40 },
  typography: {
    sectionSize: 11,
    tableHeaderSize: 8,
    tableBodySize: 7.5,
    cellPadding: 4,
    lineSpacing: 9.5,
  },
  table: { borderWidth: 0.5, headerHeight: 16, rowMinHeight: 16, fieldMinHeight: 18 },
  columns: {
    measuredStandard: { ...DEFAULT_STANDARD_WEIGHTS },
    measuredKpr: { ...DEFAULT_KPR_WEIGHTS },
    unmeasured: { ...DEFAULT_UNMEASURED_WEIGHTS },
    customerDetails: { ...DEFAULT_CUSTOMER_DETAIL_WEIGHTS },
    bankTerms: { ...DEFAULT_BANK_TERMS_WEIGHTS },
    totals: { ...DEFAULT_TOTAL_WEIGHTS },
  },
  sections: {
    customerDetails: true,
    bankTerms: true,
    signatures: true,
    cad: true,
    bom: true,
    glassSchedule: true,
    cuttingSummary: true,
  },
  colors: {
    headerBand: "#C44A10",
    tableHead: "#FFF3E6",
    totalsBg: "#FFFBF6",
    ink: "#1A0A00",
    muted: "#7A5030",
    line: "#E2D3C4",
  },
};

function finiteNumber(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function safeColor(value: unknown, fallback: string): string {
  const raw = String(value ?? "").trim();
  return /^#[0-9a-f]{6}$/i.test(raw) ? raw.toUpperCase() : fallback;
}

function normalizeWeights<T extends string>(
  value: unknown,
  defaults: Record<T, number>,
): Record<T, number> {
  const source = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const result = {} as Record<T, number>;
  for (const key of Object.keys(defaults) as T[]) {
    result[key] = finiteNumber(source[key], defaults[key], 0.25, 20);
  }
  return result;
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

/** Normalize untrusted localStorage/API JSON into a bounded renderer config. */
export function normalizePdfLayout(value: unknown): PdfLayout {
  const source = value && typeof value === "object" ? value as Record<string, any> : {};
  const page = source.page && typeof source.page === "object" ? source.page : {};
  const header = source.header && typeof source.header === "object" ? source.header : {};
  const typography = source.typography && typeof source.typography === "object" ? source.typography : {};
  const table = source.table && typeof source.table === "object" ? source.table : {};
  const columns = source.columns && typeof source.columns === "object" ? source.columns : {};
  const sections = source.sections && typeof source.sections === "object" ? source.sections : {};
  const colors = source.colors && typeof source.colors === "object" ? source.colors : {};

  return {
    page: {
      margin: finiteNumber(page.margin, DEFAULT_PDF_LAYOUT.page.margin, 18, 56),
    },
    header: {
      bandHeight: finiteNumber(header.bandHeight, DEFAULT_PDF_LAYOUT.header.bandHeight, 36, 90),
      logoHeight: finiteNumber(header.logoHeight, DEFAULT_PDF_LAYOUT.header.logoHeight, 20, 72),
    },
    typography: {
      sectionSize: finiteNumber(typography.sectionSize, DEFAULT_PDF_LAYOUT.typography.sectionSize, 8, 18),
      tableHeaderSize: finiteNumber(typography.tableHeaderSize, DEFAULT_PDF_LAYOUT.typography.tableHeaderSize, 5, 14),
      tableBodySize: finiteNumber(typography.tableBodySize, DEFAULT_PDF_LAYOUT.typography.tableBodySize, 5, 13),
      cellPadding: finiteNumber(typography.cellPadding, DEFAULT_PDF_LAYOUT.typography.cellPadding, 1, 10),
      lineSpacing: finiteNumber(typography.lineSpacing, DEFAULT_PDF_LAYOUT.typography.lineSpacing, 6, 18),
    },
    table: {
      borderWidth: finiteNumber(table.borderWidth, DEFAULT_PDF_LAYOUT.table.borderWidth, 0, 3),
      headerHeight: finiteNumber(table.headerHeight, DEFAULT_PDF_LAYOUT.table.headerHeight, 10, 30),
      rowMinHeight: finiteNumber(table.rowMinHeight, DEFAULT_PDF_LAYOUT.table.rowMinHeight, 16, 80),
      fieldMinHeight: finiteNumber(table.fieldMinHeight, DEFAULT_PDF_LAYOUT.table.fieldMinHeight, 18, 120),
    },
    columns: {
      measuredStandard: normalizeWeights(columns.measuredStandard, DEFAULT_STANDARD_WEIGHTS),
      measuredKpr: normalizeWeights(columns.measuredKpr, DEFAULT_KPR_WEIGHTS),
      unmeasured: normalizeWeights(columns.unmeasured, DEFAULT_UNMEASURED_WEIGHTS),
      customerDetails: normalizeWeights(columns.customerDetails, DEFAULT_CUSTOMER_DETAIL_WEIGHTS),
      bankTerms: normalizeWeights(columns.bankTerms, DEFAULT_BANK_TERMS_WEIGHTS),
      totals: normalizeWeights(columns.totals, DEFAULT_TOTAL_WEIGHTS),
    },
    sections: {
      customerDetails: bool(sections.customerDetails, true),
      bankTerms: bool(sections.bankTerms, true),
      signatures: bool(sections.signatures, true),
      cad: bool(sections.cad, true),
      bom: bool(sections.bom, true),
      glassSchedule: bool(sections.glassSchedule, true),
      cuttingSummary: bool(sections.cuttingSummary, true),
    },
    colors: {
      headerBand: safeColor(colors.headerBand, DEFAULT_PDF_LAYOUT.colors.headerBand),
      tableHead: safeColor(colors.tableHead, DEFAULT_PDF_LAYOUT.colors.tableHead),
      totalsBg: safeColor(colors.totalsBg, DEFAULT_PDF_LAYOUT.colors.totalsBg),
      ink: safeColor(colors.ink, DEFAULT_PDF_LAYOUT.colors.ink),
      muted: safeColor(colors.muted, DEFAULT_PDF_LAYOUT.colors.muted),
      line: safeColor(colors.line, DEFAULT_PDF_LAYOUT.colors.line),
    },
  };
}

export function pdfColumnLabels(columns: readonly string[]): Record<string, string> {
  return Object.fromEntries(columns.map((key) => [
    key,
    key === "serial" ? "S.No" : key === "totalSft" ? "T.SFT" : key === "sft" ? "SFT" : key === "rate" ? "Rate" : key === "total" ? "Total" : key === "code" ? "Code" : key === "description" ? "Description" : key[0].toUpperCase() + key.slice(1),
  ]));
}
