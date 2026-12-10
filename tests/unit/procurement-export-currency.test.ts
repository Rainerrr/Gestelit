import { describe, expect, it } from "vitest";
import { buildWorkbook } from "@/lib/export/xlsx";
import { procurementWorkbookSpec, supplierSummarySheet } from "@/lib/procurement/export";
import type { ItemAgg, ProcurementLine, QuarterPivotRow, SupplierAgg } from "@/lib/procurement/ledger";

/** Admin round 2: a range with ₪ and $ lines keeps typed money, 4-decimal unit prices and per-currency totals. */
const line = (over: Partial<ProcurementLine>): ProcurementLine => ({
  invoice_at: "2026-03-02T00:00:00+00:00", invoice_no: "1001", supplier_code: 7, supplier_name: "נוי", item_code: "LAM-M",
  item_name: "למינציה מט 32 מיקרון", unit: "מטר", quantity: 5000, unit_price: 0.7468, line_amount: 3734, currency: "ILS", ...over,
} as ProcurementLine);

const lines = [line({}), line({ invoice_no: "1002", unit_price: 0.66, line_amount: 3300 }), line({ invoice_no: "1003", supplier_name: "Getter", unit_price: 1.0758, line_amount: 2689.5, quantity: 2500, currency: "USD" })];
const item = (over: Partial<ItemAgg>): ItemAgg => ({
  key: "k", item_code: "LAM-M", item_name: "למינציה מט", unit: "מטר", lines: 2, suppliers: 1, quantity: 10000, avgPrice: 0.7467857,
  lastPrice: 0.66, lastDate: "2026-03-02", amount: 7034, currency: "ILS", ...over,
} as ItemAgg);
const pivotRow = (over: Partial<QuarterPivotRow>): QuarterPivotRow => ({
  key: "p", item_code: "LAM-M", item_name: "למינציה מט", supplier_name: "נוי", unit: "מטר", currency: "ILS",
  cells: { "2026-01-01": { amount: 7034, price: 0.7034, quantity: 10000 } }, priceDelta: null, quarterlyRate: null, amount: 7034, ...over,
} as QuarterPivotRow);
const supplier = (over: Partial<SupplierAgg>): SupplierAgg => ({
  key: "s", supplier_code: 7, supplier_name: "נוי", role: null, origin: null, invoices: 2, lines: 2, amount: 7034, other: [], share: 100, lastInvoice: "2026-03-02", ...over,
});

function build() {
  return buildWorkbook(procurementWorkbookSpec({
    lines,
    suppliers: [supplier({}), supplier({ key: "g", supplier_code: 9, supplier_name: "Getter", amount: null, other: [{ currency: "USD", amount: 2689.5 }], share: null })],
    items: [item({}), item({ key: "u", item_code: "LAM-G", currency: "USD", avgPrice: 1.0758, amount: 2689.5 })],
    pivot: { rows: [pivotRow({}), pivotRow({ key: "q", supplier_name: "Getter", currency: "USD", cells: { "2026-01-01": { amount: 2689.5, price: 1.0758, quantity: 2500 } } })], quarters: ["2026-01-01"] },
    details: { title: "רכש" },
  }));
}

describe("procurement workbook with mixed currencies", () => {
  it("formats each line in its own currency and keeps 4-decimal unit prices", () => {
    const sheet = build().getWorksheet("פירוט שורות")!;
    expect(sheet.getRow(2).getCell(9).numFmt).toBe('#,##0.00## "₪"');
    expect(sheet.getRow(4).getCell(9).numFmt).toBe('#,##0.00## "$"');
    expect(sheet.getRow(4).getCell(10).numFmt).toBe('#,##0.00 "$"');
    expect(sheet.getRow(4).getCell(11).value).toBe("דולר");
  });

  it("adds one total row per currency on the lines, item and quarter sheets", () => {
    const book = build();
    const lineSheet = book.getWorksheet("פירוט שורות")!;
    expect(lineSheet.getRow(5).getCell(1).value).toBe("סה״כ ₪ (2 שורות)");
    expect(lineSheet.getRow(6).getCell(1).value).toBe("סה״כ $ (שורה אחת)");
    expect(lineSheet.getRow(6).getCell(10).numFmt).toBe('#,##0.00 "$"');
    const items = book.getWorksheet("סיכום לפי פריט")!;
    expect(items.getRow(2).getCell(7).numFmt).toBe('#,##0.00## "₪"');
    expect(items.getRow(2).getCell(7).value).toBeCloseTo(0.7467857);
    expect(items.getRow(4).getCell(1).value).toBe("סה״כ ₪ (פריט אחד)");
    const quarters = book.getWorksheet("סיכום רבעוני")!;
    expect(String(quarters.getRow(4).getCell(1).value)).toContain("סה״כ ₪");
    expect(String(quarters.getRow(5).getCell(1).value)).toContain("סה״כ $");
  });

  it("puts each other currency of a supplier in its own numeric column with a total", () => {
    const sheet = supplierSummarySheet([supplier({ other: [{ currency: "USD", amount: 2689.5 }] })]);
    const column = sheet.columns.find((c) => c.key === "other:USD")!;
    expect(column).toMatchObject({ type: "money", currency: "USD", sum: true, label: "סכום (דולר)" });
    expect(sheet.rows[0]["other:USD"]).toBe(2689.5);
    const book = build().getWorksheet("סיכום לפי ספק")!;
    const header = book.getRow(1).values as unknown[];
    const index = header.indexOf("סכום (דולר)");
    expect(book.getColumn(index).numFmt).toBe('#,##0.00 "$"');
    expect(JSON.stringify(book.getRow(4).getCell(index).value)).toContain("SUBTOTAL(109");
  });

  it("keeps the single total row when every line is in shekels", () => {
    const sheet = buildWorkbook(procurementWorkbookSpec({ lines: lines.slice(0, 2), details: { title: "רכש" } })).getWorksheet("פירוט שורות")!;
    expect(sheet.getRow(4).getCell(1).value).toBe("סה״כ (2 שורות)");
    expect(JSON.stringify(sheet.getRow(4).getCell(10).value)).toContain("SUBTOTAL(109");
    expect(sheet.getRow(4).getCell(10).numFmt).toBe('#,##0.00 "₪"');
  });
});
