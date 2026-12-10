import { describe, expect, it } from "vitest";
import { buildWorkbook } from "@/lib/export/xlsx";
import { paperWorkbookSpec } from "@/lib/paper/export";
import { isLaminationFamily, laminationBoard, laminationFamilies, laminationLines, laminationSupplierRows } from "@/lib/paper/lamination";
import type { PaperAnalysis, PaperRow } from "@/lib/paper/summary";
import type { ProcurementLine } from "@/lib/procurement/ledger";

/** Admin round 2: lamination is on the paper workbook (R8), in metres, never in a ton column or total. */
const paperRow = (patch: Partial<PaperRow>): PaperRow => ({
  paper_type: "אופסט", year: 2026, supplier_code: 1, supplier_name: "גטר", unit: "ק\"ג", currency: "ILS", line_count: 1, invoice_count: 1,
  item_count: 1, amount: 4940, quantity: 1000, weighted_unit_price: 4.94, tons: 1, unit_missing: false, unconfirmed_lines: 0, latest_sync: null, ...patch,
});
const line = (patch: Partial<ProcurementLine>): ProcurementLine => ({
  invoice_at: "2026-03-02T00:00:00+00:00", invoice_no: "1", supplier_code: 2, supplier_name: "נוי", item_code: "LAM-M32", item_name: "למינציה מט 32 מיקרון",
  unit: "מטר", quantity: 10000, unit_price: 0.64, line_amount: 6400, currency: "ILS", ...patch,
} as ProcurementLine);
const data = (rows: PaperRow[]): PaperAnalysis => ({
  from: "2025-01-01", to: "2026-12-10", paperTypeFilter: "", rows, rowsTruncated: false, items: [], paperTypes: ["אופסט"], latestSync: null,
  coverage: { missingUnitLines: 0, unconfirmedLines: 0 },
} as unknown as PaperAnalysis);
const originOf = (code: number | null) => (code === 1 ? "import" as const : "local" as const);
const years = [2025, 2026];

describe("lamination on the paper board and workbook", () => {
  const lines = laminationLines([
    line({}), line({ invoice_no: "2", item_name: "למינציה מבריקה 32 מיקרון", quantity: 8000, unit_price: 0.6, line_amount: 4800 }),
    line({ invoice_no: "3", item_name: "נייר אופסט 80 גרם" }), line({ invoice_no: "4", currency: "USD" }),
  ]);
  it("keeps only lamination lines in shekels and names the matte / gloss families", () => {
    expect(lines).toHaveLength(2);
    expect(laminationFamilies(lines).every(isLaminationFamily)).toBe(true);
    const board = laminationBoard(lines, years, originOf);
    expect(board).toHaveLength(2);
    expect(board[0].unit).toBe("מטר");
    expect(board.find((row) => row.family.includes("מט"))?.cells[2026]).toMatchObject({ quantity: 10000, price: 0.64 });
  });

  it("adds a למינציה sheet and supplier rows with blank tons, outside the ton total", () => {
    const board = laminationBoard(lines, years, originOf);
    const spec = paperWorkbookSpec(data([paperRow({}), paperRow({ currency: "USD", amount: 1000, weighted_unit_price: 1 })]), originOf, {
      lamination: { rows: board, suppliers: laminationSupplierRows(lines, years) },
    });
    expect(spec.sheets.map((sheet) => sheet.name)).toEqual(["נייר לפי משפחה ושנה", "למינציה", "לפי ספק"]);
    const lam = spec.sheets[1];
    expect(lam.columns.map((column) => column.label)).toEqual(expect.arrayContaining(["כמות (מטר)", "₪ למטר"]));
    expect(lam.columns.some((column) => column.label.includes("טון"))).toBe(false);
    const suppliers = spec.sheets[2];
    const lamRows = suppliers.rows.filter((row) => String(row.paper_type).startsWith("למינציה"));
    expect(lamRows).toHaveLength(2);
    expect(lamRows.every((row) => row.tons === null)).toBe(true);
    // Mixed ₪ / $: money stays typed per row with one total per currency.
    const book = buildWorkbook(spec).getWorksheet("לפי ספק")!;
    const header = book.getRow(1).values as unknown[];
    const amountCol = header.indexOf("סכום");
    expect(book.getRow(3).getCell(amountCol).numFmt).toBe('#,##0.00 "$"');
    const labels = [book.getRow(6).getCell(1).value, book.getRow(7).getCell(1).value].map(String);
    expect(labels[0]).toContain("סה״כ ₪");
    expect(labels[1]).toContain("סה״כ $");
  });
});
