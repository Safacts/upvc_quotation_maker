// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import React from "react";
import { PDFDocument } from "pdf-lib";
import { quotationTotals } from "@/lib/pricing";
import { buildQuotationPdf } from "@/lib/quotation-pdf";
import {
  BANK_TERMS_COLUMNS,
  CUSTOMER_DETAIL_COLUMNS,
  DEFAULT_PDF_LAYOUT,
  KPR_MEASURED_COLUMNS,
  STANDARD_MEASURED_COLUMNS,
  TOTAL_COLUMNS,
  UNMEASURED_COLUMNS,
  normalizePdfLayout,
} from "@/lib/pdf-customizer";
import PdfCustomizerClient from "../app/[slug]/console/pdf-customizer/PdfCustomizerClient";

const QUOTATION_RESPONSE = {
  quotation: {
    id: "quote-id",
    client_id: "test-client",
    quote_no: "Q-001",
    date: "2026-12-09",
    customer_name: "Test Customer",
    contact_no: "9876543210",
    email: "customer@example.com",
    address: "Hyderabad",
    reference: "Reference",
    supplier_company: "",
    status: "draft",
    transport_cost: 0,
    include_gst: true,
    gst_percentage: 18,
    is_interstate: false,
    advance_paid: 0,
  },
  measured_items: [{ id: "m-1", code: "W-01", description: "Sliding window", glass: "5mm clear", width: 1200, height: 1200, units: 1, rate: 500 }],
  unmeasured_items: [{ id: "u-1", description: "Installation", units: 1, rate: 250 }],
  totals: { totalSqft: 15.5, subtotal: 850, transport: 0, gstPercentage: 18, gstAmount: 153, grandTotal: 1003, advancePaid: 0, balanceDue: 1003 },
  branding: {
    companyName: "Test Fabricator",
    companyAddress: "Hyderabad",
    companyProprietor: "",
    companyContact: "",
    gstNumber: "",
    logoUrl: "",
    watermarkUrl: "",
    bankName: "Test Bank",
    bankBranch: "Hyderabad",
    bankAccountNo: "",
    bankIfsc: "",
    termsAndConditions: ["Payment due on delivery"],
  },
};

const EDITABLE_COLUMN_GROUPS = {
  customerDetails: CUSTOMER_DETAIL_COLUMNS,
  measuredStandard: STANDARD_MEASURED_COLUMNS,
  measuredKpr: KPR_MEASURED_COLUMNS,
  unmeasured: UNMEASURED_COLUMNS,
  totals: TOTAL_COLUMNS,
  bankTerms: BANK_TERMS_COLUMNS,
} as const;

const SCALAR_BOUNDS = {
  "page.margin": [18, 56],
  "header.bandHeight": [36, 90],
  "header.logoHeight": [20, 72],
  "typography.sectionSize": [8, 18],
  "typography.tableHeaderSize": [5, 14],
  "typography.tableBodySize": [5, 13],
  "typography.cellPadding": [1, 10],
  "typography.lineSpacing": [6, 18],
  "table.borderWidth": [0, 3],
  "table.headerHeight": [10, 30],
  "table.rowMinHeight": [16, 80],
  "table.fieldMinHeight": [18, 120],
} as const;

// sectionSize is a normalized renderer token but is intentionally not exposed
// as a console field; the other scalar tokens each have a visible number input.
const SCALAR_INPUT_BOUNDS = Object.fromEntries(
  Object.entries(SCALAR_BOUNDS).filter(([path]) => path !== "typography.sectionSize"),
);

function stubCustomizerFetch() {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/api/console/pdf-customizer/quotation?")) {
      return { ok: true, json: async () => QUOTATION_RESPONSE };
    }
    return {
      ok: true,
      json: async () => ({ layout: JSON.parse(JSON.stringify(DEFAULT_PDF_LAYOUT)), branding: QUOTATION_RESPONSE.branding }),
    };
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderReadyCustomizer(slug: string) {
  const view = render(React.createElement(PdfCustomizerClient, { slug, initialQuotationId: "Q-001" }));
  return waitFor(() => {
    expect(document.body.textContent).toMatch(/Loaded.*Q-001/);
  }).then(() => view);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("quotation PDF customizer", () => {
  it("normalizes unsafe layout values without allowing renderer escape", () => {
    const layout = normalizePdfLayout({
      page: { margin: 999 },
      typography: { tableBodySize: -20 },
      colors: { headerBand: "javascript:alert(1)" },
      columns: { measuredStandard: { description: 1000 } },
      sections: { cad: false },
    });

    expect(layout.page.margin).toBe(56);
    expect(layout.typography.tableBodySize).toBe(5);
    expect(layout.colors.headerBand).toBe(DEFAULT_PDF_LAYOUT.colors.headerBand);
    expect(layout.columns.measuredStandard.description).toBe(20);
    expect(layout.sections.cad).toBe(false);
    expect(layout.sections.bankTerms).toBe(true);
  });

  it("clamps every scalar and column weight at its documented minimum and maximum", () => {
    const lowColumns = Object.fromEntries(Object.entries(EDITABLE_COLUMN_GROUPS).map(([group, columns]) => [
      group,
      Object.fromEntries(columns.map((column) => [column, -999])),
    ]));
    const highColumns = Object.fromEntries(Object.entries(EDITABLE_COLUMN_GROUPS).map(([group, columns]) => [
      group,
      Object.fromEntries(columns.map((column) => [column, 999])),
    ]));

    const low = normalizePdfLayout({
      page: { margin: -999 },
      header: { bandHeight: -999, logoHeight: -999 },
      typography: { sectionSize: -999, tableHeaderSize: -999, tableBodySize: -999, cellPadding: -999, lineSpacing: -999 },
      table: { borderWidth: -999, headerHeight: -999, rowMinHeight: -999, fieldMinHeight: -999 },
      columns: lowColumns,
    });
    const high = normalizePdfLayout({
      page: { margin: 999 },
      header: { bandHeight: 999, logoHeight: 999 },
      typography: { sectionSize: 999, tableHeaderSize: 999, tableBodySize: 999, cellPadding: 999, lineSpacing: 999 },
      table: { borderWidth: 999, headerHeight: 999, rowMinHeight: 999, fieldMinHeight: 999 },
      columns: highColumns,
    });

    for (const [path, [min, max]] of Object.entries(SCALAR_BOUNDS)) {
      const [section, key] = path.split(".") as [keyof typeof low, string];
      expect((low[section] as Record<string, number>)[key], `${path} minimum`).toBe(min);
      expect((high[section] as Record<string, number>)[key], `${path} maximum`).toBe(max);
    }
    for (const [group, columns] of Object.entries(EDITABLE_COLUMN_GROUPS)) {
      for (const column of columns) {
        expect(low.columns[group as keyof typeof low.columns][column], `${group}.${column} minimum`).toBe(0.25);
        expect(high.columns[group as keyof typeof high.columns][column], `${group}.${column} maximum`).toBe(20);
      }
    }
  });

  it("keeps the complete editable schema stable through JSON serialization and normalization", () => {
    const serializedInput = JSON.parse(JSON.stringify({
      page: { margin: "44" },
      header: { bandHeight: "80", logoHeight: "36" },
      typography: { sectionSize: "12", tableHeaderSize: "9", tableBodySize: "8", cellPadding: "5", lineSpacing: "11" },
      table: { borderWidth: "1.25", headerHeight: "21", rowMinHeight: "47", fieldMinHeight: "88" },
      columns: {
        measuredStandard: { description: "7.25", total: "3.5" },
        measuredKpr: { glass: "5.25" },
        unmeasured: { description: "8.1" },
        customerDetails: { address: "2.25" },
        bankTerms: { terms: "3.75" },
        totals: { rightValue: "4.2" },
      },
      sections: { customerDetails: false, cuttingSummary: false },
      colors: { headerBand: "#abcdef", line: "#123456" },
      ignored: { executable: "javascript:alert(1)" },
    }));

    const normalized = normalizePdfLayout(serializedInput);
    const roundTripped = JSON.parse(JSON.stringify(normalized));

    expect(roundTripped).toEqual(normalized);
    expect(Object.keys(roundTripped)).toEqual(["page", "header", "typography", "table", "columns", "sections", "colors"]);
    expect(Object.keys(roundTripped.columns)).toEqual(Object.keys(DEFAULT_PDF_LAYOUT.columns));
    expect(roundTripped.table).toEqual({ borderWidth: 1.25, headerHeight: 21, rowMinHeight: 47, fieldMinHeight: 88 });
    expect(roundTripped.columns.measuredStandard.description).toBe(7.25);
    expect(roundTripped.columns.measuredKpr.glass).toBe(5.25);
    expect(roundTripped.columns.customerDetails.address).toBe(2.25);
    expect(roundTripped.columns.bankTerms.terms).toBe(3.75);
    expect(roundTripped.columns.totals.rightValue).toBe(4.2);
    expect(roundTripped.colors.headerBand).toBe("#ABCDEF");
    expect(roundTripped.ignored).toBeUndefined();
  });

  it.each([
    ["standard measured", "testclient", STANDARD_MEASURED_COLUMNS],
    ["KPR measured", "kprupvc", KPR_MEASURED_COLUMNS],
  ] as const)("renders and responds to every %s, detail, totals, and bank/terms handle", async (_name, slug, measuredColumns) => {
    stubCustomizerFetch();
    const view = await renderReadyCustomizer(slug);
    const renderedGroups = [
      ["customerDetails", CUSTOMER_DETAIL_COLUMNS],
      [slug === "kprupvc" ? "measuredKpr" : "measuredStandard", measuredColumns],
      ["unmeasured", UNMEASURED_COLUMNS],
      ["totals", TOTAL_COLUMNS],
      ["bankTerms", BANK_TERMS_COLUMNS],
    ] as const;
    const expectedHandleCount = renderedGroups.reduce((sum, [, columns]) => sum + columns.length - 1, 0);
    const handles = [...document.querySelectorAll<HTMLButtonElement>(".vc-pdf-resize-column")];

    expect(handles).toHaveLength(expectedHandleCount);
    expect(document.querySelectorAll(".vc-pdf-resize-row-header")).toHaveLength(2);
    expect(document.querySelectorAll(".vc-pdf-resize-row-data")).toHaveLength(2);
    expect(document.querySelectorAll(".vc-pdf-resize-row-field")).toHaveLength(4);
    const fieldHeightInput = document.querySelector<HTMLInputElement>('input[type="number"][min="18"][max="120"]');
    const fieldHeightHandle = document.querySelector<HTMLButtonElement>(".vc-pdf-resize-row-field");
    expect(fieldHeightInput).not.toBeNull();
    expect(fieldHeightHandle).not.toBeNull();
    const beforeFieldHeight = Number(fieldHeightInput!.value);
    fireEvent.pointerDown(fieldHeightHandle!, { pointerId: 99, clientY: 0 });
    fireEvent.pointerMove(window, { pointerId: 99, clientY: 40 });
    await waitFor(() => expect(Number(fieldHeightInput!.value)).toBeGreaterThan(beforeFieldHeight));
    fireEvent.pointerUp(window, { pointerId: 99 });
    expect(document.querySelector<HTMLElement>(".vc-pdf-detail-grid > div")?.style.minHeight).toBe(`${fieldHeightInput!.value}px`);
    expect(document.querySelectorAll('input[type="range"]')).toHaveLength(renderedGroups.reduce((sum, [, columns]) => sum + columns.length, 0));
    expect(document.querySelectorAll('input[type="range"][min="0.25"][max="20"]')).toHaveLength(renderedGroups.reduce((sum, [, columns]) => sum + columns.length, 0));

    let handleOffset = 0;
    for (const [group, columns] of renderedGroups) {
      const groupHandles = handles.slice(handleOffset, handleOffset + columns.length - 1);
      expect(groupHandles, `${group} handle count`).toHaveLength(columns.length - 1);
      for (let index = 0; index < groupHandles.length; index += 1) {
        const leftKey = columns[index];
        const rightKey = columns[index + 1];
        const leftInput = document.getElementById(`${group}-${leftKey}`) as HTMLInputElement;
        const rightInput = document.getElementById(`${group}-${rightKey}`) as HTMLInputElement;
        const beforeLeft = Number(leftInput.value);
        const beforeRight = Number(rightInput.value);
        const pairTotal = beforeLeft + beforeRight;
        const delta = beforeLeft >= pairTotal - 0.25 ? -1000 : 1000;

        expect(groupHandles[index].getAttribute("aria-label")).toContain("Resize");
        fireEvent.pointerDown(groupHandles[index], { pointerId: index + 1, clientX: 0, clientY: 0 });
        await waitFor(() => expect(document.body.textContent).toContain("Drag"));
        fireEvent.pointerMove(window, { pointerId: index + 1, clientX: delta, clientY: 0 });
        await waitFor(() => expect(Number(leftInput.value)).not.toBe(beforeLeft));
        fireEvent.pointerUp(window, { pointerId: index + 1 });

        const afterLeft = Number(leftInput.value);
        const afterRight = Number(rightInput.value);
        expect(afterLeft).toBeGreaterThanOrEqual(0.25);
        expect(afterRight).toBeGreaterThanOrEqual(0.25);
        expect(afterLeft).toBeLessThanOrEqual(pairTotal - 0.25);
        expect(afterRight).toBeLessThanOrEqual(pairTotal - 0.25);
        expect(afterLeft + afterRight).toBeCloseTo(pairTotal, 5);
      }
      handleOffset += groupHandles.length;
    }

    const scalarInputs = [...document.querySelectorAll<HTMLInputElement>('input[type="number"]:not(.vc-pdf-number)')];
    expect(scalarInputs).toHaveLength(Object.keys(SCALAR_INPUT_BOUNDS).length);
    for (const input of scalarInputs) {
      expect(Number(input.min)).toBeGreaterThanOrEqual(0);
      expect(Number(input.max)).toBeGreaterThan(Number(input.min));
      fireEvent.change(input, { target: { value: "999999" } });
    }
    await waitFor(() => {
      for (const input of scalarInputs) expect(Number(input.value)).toBeLessThanOrEqual(Number(input.max));
    });
    view.unmount();
  });

  it("renders a customized PDF with table and section settings", async () => {
    const measured = [{ code: "W-01", description: "Sliding window", glass: "5mm clear", width: 1200, height: 1200, units: 1, rate: 500 }];
    const unmeasured = [{ description: "Installation", units: 1, rate: 250 }];
    const totals = quotationTotals({ transport_cost: 0, include_gst: true, gst_percentage: 18 }, measured, unmeasured);
    const bytes = await buildQuotationPdf({
      quoteNo: "TEST-001",
      date: "2026-12-02",
      customerName: "Test Customer",
      contactNo: "",
      email: "",
      address: "",
      reference: "",
      supplierCompany: "",
      measured,
      unmeasured,
      totals,
      companyName: "Test Fabricator",
      companyAddress: "Hyderabad",
      companyProprietor: "",
      companyContact: "",
      gstNumber: "",
      bankName: "",
      bankBranch: "",
      bankAccountNo: "",
      bankIfsc: "",
      termsAndConditions: [],
      includeCad: false,
      layout: {
        ...DEFAULT_PDF_LAYOUT,
        page: { margin: 44 },
        sections: { ...DEFAULT_PDF_LAYOUT.sections, cad: false, signatures: false },
        columns: {
          ...DEFAULT_PDF_LAYOUT.columns,
          measuredStandard: { ...DEFAULT_PDF_LAYOUT.columns.measuredStandard, description: 8, glass: 2 },
        },
      },
    });

    const document = await PDFDocument.load(bytes);
    expect(bytes.byteLength).toBeGreaterThan(500);
    expect(document.getPageCount()).toBeGreaterThanOrEqual(1);
    expect(document.getPage(0).getWidth()).toBeCloseTo(595.28, 1);
  });
});
