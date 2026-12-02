import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { quotationTotals } from "@/lib/pricing";
import { buildQuotationPdf } from "@/lib/quotation-pdf";
import { DEFAULT_PDF_LAYOUT, normalizePdfLayout } from "@/lib/pdf-customizer";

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
