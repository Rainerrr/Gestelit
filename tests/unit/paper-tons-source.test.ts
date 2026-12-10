import { describe, expect, it } from "vitest";
import { buildWorkbook } from "@/lib/export/xlsx";
import { paperBoard } from "@/lib/paper/board";
import { cellTonsSource, paperWorkbookSpec } from "@/lib/paper/export";
import { paperNoTonsLines, summarizePaper, type PaperAnalysis, type PaperRow } from "@/lib/paper/summary";

/** Tons from sheets (BINA keeps no unit on paper lines): the board, the AI roll-up and the Excel say where tons came from. */
const row = (patch: Partial<PaperRow>): PaperRow => ({
  paper_type: "נטול עץ", year: 2026, supplier_code: 1, supplier_name: "נייר חדרה", unit: null, currency: "ILS", line_count: 1, invoice_count: 1,
  item_count: 1, amount: 8056, quantity: null, weighted_unit_price: null, tons: 2.11968, unit_missing: true, unconfirmed_lines: 1, latest_sync: null,
  tons_source: "sheets", sheets: 46000, currency_assumed_lines: 1, ...patch,
});
const rows = [
  row({}),
  row({ unit: "טון", unit_missing: false, quantity: 3, tons: 3, amount: 12000, tons_source: "unit", sheets: null, currency_assumed_lines: 0 }),
  row({ tons: null, tons_source: null, sheets: null, amount: 500, line_count: 4 }),
  // Implied ₪/t out of range: the ₪ count, the tons are set aside for review.
  row({ tons: null, tons_source: "suspect", sheets: 10000, suspect_tons: 0.9043, amount: 90, line_count: 2 }),
  // Sheets that arrived on a line with amount 0: in the tons, not in ₪ per ton.
  row({ tons: 1, priced_tons: 0, no_price_lines: 1, sheets: 20000, amount: 0, currency_assumed_lines: 1 }),
];
const local = () => "local" as const;

describe("tons from sheets on the paper board", () => {
  const board = paperBoard(rows, local, [2026]);
  const cell = board[0].cells[2026];

  it("adds sheet tons to unit tons, prices them in ₪ and counts the lines still without tons", () => {
    expect(cell.tons).toBeCloseTo(6.11968, 5);
    // The suspect ₪90 is in the ₪ total but not in ₪ per ton; the amount-0 ton is in the tons, not in ₪ per ton.
    expect(cell.pricePerTon).toBeCloseTo((8056 + 12000) / 5.11968, 3);
    expect(cell.pricedTons).toBeCloseTo(5.11968, 5);
    expect(cell.ilsAmount).toBe(8056 + 12000 + 500 + 90);
    expect(cell).toMatchObject({ partial: true, lines: 9, noTonsLines: 4, sheetTonsLines: 2, suspectLines: 2, noPriceLines: 1 });
    expect(cellTonsSource(cell)).toBe("mixed");
    expect(cellTonsSource({ tons: 2, lines: 1, noTonsLines: 0, sheetTonsLines: 1, suspectLines: 0 })).toBe("sheets");
    expect(cellTonsSource({ tons: 2, lines: 3, noTonsLines: 0, sheetTonsLines: 1, suspectLines: 2 })).toBe("sheets");
    expect(cellTonsSource({ tons: 2, lines: 1, noTonsLines: 0, sheetTonsLines: 0, suspectLines: 0 })).toBe("unit");
    expect(cellTonsSource({ tons: null, lines: 1, noTonsLines: 1, sheetTonsLines: 0, suspectLines: 0 })).toBeNull();
  });

  it("keeps missing-unit and no-tons apart in the AI roll-up", () => {
    const ils = summarizePaper(rows)[0].years[0].cells[0];
    expect(ils).toMatchObject({ missingUnitLines: 8, noTonsLines: 4, suspectLines: 2, noPriceLines: 1, sheetTonsLines: 2, tonsCoverage: "partial" });
    expect(ils.tons).toBeCloseTo(6.11968, 5);
    expect(ils.pricePerTon).toBeCloseTo((8056 + 12000) / 5.11968, 3);
  });

  it("reads lines without tons from the new coverage, and from the old one before the migration", () => {
    expect(paperNoTonsLines({ missingUnitLines: 6663, tonsMissingLines: 120 })).toBe(120);
    expect(paperNoTonsLines({ missingUnitLines: 6663 })).toBe(6663);
    expect(paperNoTonsLines(undefined)).toBe(0);
  });
});

describe("the paper workbook carries the source of the tons", () => {
  const data = {
    from: "2026-01-01", to: "2026-12-10", paperTypeFilter: "", rows, rowsTruncated: false, items: [], paperTypes: ["נטול עץ"], latestSync: null,
    coverage: { missingUnitLines: 8, tonsMissingLines: 4, tonsSuspectLines: 2, tonsNoPriceLines: 1, tonsFromSheetsLines: 2, tonsFromUnitLines: 1, currencyAssumedLines: 9, unconfirmedLines: 9 },
  } as unknown as PaperAnalysis;
  const spec = paperWorkbookSpec(data, local);

  it("names the source per row, keeps numbers in numeric columns and says it in פרטים", () => {
    const [summary, suppliers] = spec.sheets;
    expect(summary.columns.map((column) => column.label)).toEqual(expect.arrayContaining(["מקור הטון", "שורות עם טון מגיליונות", "שורות לבדיקה", "שורות עם טון בלי מחיר", "שורות בלי טון"]));
    expect(summary.columns.map((column) => column.label)).not.toContain("שורות ללא יחידה");
    expect(summary.rows[0]).toMatchObject({ tonsSource: "mixed", noTonsLines: 4, sheetTonsLines: 2, suspectLines: 2, noPriceLines: 1 });
    expect(suppliers.rows.map((r) => r.tons_source)).toEqual(["sheets", "unit", null, "suspect", "sheets"]);
    expect(suppliers.rows.map((r) => r.sheets)).toEqual([46000, null, null, 10000, 20000]);
    expect(String(suppliers.rows[4].note)).toContain("שורות בסכום 0");
    expect(suppliers.rows[3]).toMatchObject({ tons: null, suspect_tons: 0.9043, amount: 90 });
    expect(String(suppliers.rows[3].note)).toContain("לבדיקה");
    expect(String(suppliers.rows[0].note)).toContain("טון מחושב מגודל גיליון × משקל × כמות גיליונות");
    expect(String(suppliers.rows[0].note)).toContain("מטבע ריק ב-BINA = ₪");
    expect(spec.details?.caveats?.join(" ")).toContain("מטבע ריק ב-BINA = ₪");
    expect(spec.details?.caveats?.join(" ")).toMatch(/4 שורות נייר בלי טון/);
    expect(spec.details?.caveats?.join(" ")).toMatch(/2 שורות נייר לבדיקה/);
    expect(spec.details?.caveats?.join(" ")).toMatch(/1 שורות נייר עם טון וסכום 0/);

    const book = buildWorkbook(spec);
    const sheet = book.getWorksheet("לפי ספק")!;
    const header = sheet.getRow(1).values as unknown[];
    expect(header).toContain("מקור הטון");
    expect(typeof sheet.getRow(2).getCell(header.indexOf("גיליונות")).value).toBe("number");
    expect(sheet.getRow(2).getCell(header.indexOf("מקור הטון")).value).toBe("גיליונות × גודל × משקל");
    expect(book.getWorksheet("פרטים")).toBeTruthy();
  });
});
