import { beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";

const mocks = vi.hoisted(() => ({
  lines: vi.fn(),
  save: vi.fn(),
  load: vi.fn(),
  salesQuery: vi.fn(),
}));
vi.mock("@/lib/ai/tables/procurement-lines", async (original) => ({
  ...(await original<typeof import("@/lib/ai/tables/procurement-lines")>()),
  fetchProcurementInvoiceLines: mocks.lines,
}));
vi.mock("@/lib/ai/tables/store", async (original) => ({
  ...(await original<typeof import("@/lib/ai/tables/store")>()),
  saveTableExport: mocks.save,
  loadTableExport: mocks.load,
}));
vi.mock("@/lib/ai/query/sales-execute", () => ({ runSalesAnalyticsQuery: mocks.salesQuery }));
vi.mock("@/lib/auth/portal-session", () => ({ getPortalSessionUser: vi.fn(async () => ({ id: "11111111-1111-4111-8111-111111111111", portal_role: "purchasing" })) }));

import { buildWorkbook, buildWorkbookBuffer, safeSheetName } from "@/lib/export/xlsx";
import { deriveGrammage, deriveThickness, deriveWidth } from "@/lib/ai/tables/item-derivations";
import { deriveFamily, deriveFinish, deriveSize } from "@/lib/ai/tables/item-derivations";
import {
  groupFamilyYear,
  purchaseTableSheets,
  purchaseTableSummary,
  runPurchaseTable,
  purchaseTableArtifact,
  purchaseTableWorkbook,
  validatePurchaseTableArgs,
} from "@/lib/ai/tables/purchase-table";
import { purchaseTableTool } from "@/lib/ai/tools/purchase-table-tool";
import { buildTableDownload } from "@/lib/ai/tables/download";
import { canonicalJson, specHash } from "@/lib/ai/tables/store";
import { normalizeProcurementLines } from "@/lib/ai/tables/procurement-lines";
import { buildSalesActivitySpec, isSalesListingPlan } from "@/lib/ai/tables/sales-activity-table";
import { canUseAdminApi, canUseAiTool } from "@/lib/auth/portal-policy";
import { resolveProcurementRange } from "@/lib/procurement/range";

const OWNER = "11111111-1111-4111-8111-111111111111";
const TABLE_ID = "22222222-2222-4222-8222-222222222222";
const NOW = new Date("2026-12-09T10:00:00Z");

const line = (overrides: Record<string, unknown> = {}) => ({
  invoice_at: "2026-02-10", invoice_no: "1001", supplier_code: "S1", supplier_name: "מנוי", item_code: "LAM-32",
  item_name: "למינציה מט 32 מיקרון 35 ס\"מ", unit: "מטר", quantity: 1000, unit_price: 0.5, line_amount: 500, currency: "ILS",
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.save.mockResolvedValue({ id: TABLE_ID });
});

describe("shared xlsx builder", () => {
  it("writes RTL sheets with a note, a bold frozen Hebrew header, real numbers and dates", async () => {
    const buffer = await buildWorkbookBuffer({ sheets: [{
      name: "פירוט שורות",
      note: "הערה על המקור",
      columns: [{ key: "d", label: "תאריך", type: "date" }, { key: "q", label: "כמות", type: "number" }, { key: "t", label: "תיאור" }],
      rows: [{ d: "2026-02-10", q: 12.5, t: "למינציה" }, { d: null, q: null, t: "" }],
    }] });
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(buffer as unknown as ArrayBuffer);
    const sheet = book.getWorksheet("פירוט שורות")!;
    expect(sheet.views[0]).toMatchObject({ rightToLeft: true, state: "frozen", ySplit: 2 });
    expect(sheet.getCell("A1").value).toBe("הערה על המקור");
    expect(sheet.getRow(2).values).toEqual([undefined, "תאריך", "כמות", "תיאור"]);
    expect(sheet.getCell("A2").font?.bold).toBe(true);
    expect(sheet.getCell("A3").value).toBeInstanceOf(Date);
    expect((sheet.getCell("A3").value as Date).toISOString().slice(0, 10)).toBe("2026-02-10");
    expect(sheet.getCell("B3").value).toBe(12.5);
    expect(sheet.getCell("B4").value).toBeNull();
  });
  it("freezes the first row when there is no note and keeps sheet names valid and unique", () => {
    const book = buildWorkbook({ sheets: [{ name: "a/b:c", columns: [{ key: "x", label: "x" }], rows: [] }, { name: "a/b:c", columns: [], rows: [] }] });
    expect(book.worksheets.map((sheet) => sheet.name)).toEqual(["a b c", "a b c 2"]);
    expect(book.worksheets[0].views[0]).toMatchObject({ ySplit: 1 });
    expect(safeSheetName("x".repeat(40))).toHaveLength(31);
  });
});

describe("derived purchase columns (documented regexes)", () => {
  it.each([
    ["למינציה מט 32 מיקרון 35 ס\"מ", "למינציה", "מט", "32 מיקרון · 35 ס״מ"],
    ["למינציה מבריק 25מיק' 72 cm", "למינציה", "מבריק", "25 מיקרון · 72 ס״מ"],
    ["Lamination Soft Touch Matt 30mic 320mm", "למינציה", "soft touch", "30 מיקרון · 320 מ״מ"],
    ["כרומו משי 170 גר 70x100", "כרומו", "משי", "170 גרם · 70×100"],
    ["נייר אופסט 80 גרם 64×90", "אופסט", null, "80 גרם · 64×90"],
    ["פילם BOPP gloss", "פילם", "מבריק", null],
    ["ברגים", "לא מסווג", null, null],
  ])("%s", (name, family, finish, size) => {
    expect(deriveFamily(name)).toBe(family);
    expect(deriveFinish(name)).toBe(finish);
    expect(deriveSize(name)).toBe(size);
  });
  it("does not read מט inside another word (מטר, מטבע)", () => {
    expect(deriveFinish("סרט הדבקה 50 מטר")).toBeNull();
    expect(deriveFinish("למינציה מטבע")).toBeNull();
    expect(deriveFinish("למינציה - מט")).toBe("מט");
  });
});

describe("build_purchase_table closed spec", () => {
  it("fills preset defaults, resolves Hebrew labels and stores resolved dates", () => {
    const spec = validatePurchaseTableArgs({ preset: "lamination", columns: ["ספק", "מס' חשבונית", "גודל/עובי", "quantity"], date_from: "2026-01-01" }, NOW);
    expect(spec).toMatchObject({ preset: "lamination", columns: ["supplier", "invoice_no", "size", "quantity"], date_from: "2026-01-01", date_to: "2026-12-09", range_source: "default_to", search_terms: ["למינציה", "laminat"], group_by: null });
    // Follows the shared procurement default (24 months today, year-to-date once m9/procurement lands).
    expect(validatePurchaseTableArgs({ preset: "paper" }, NOW)).toMatchObject({ range_source: "default", date_from: resolveProcurementRange({}, NOW).from, date_to: "2026-12-09", columns: expect.arrayContaining(["family", "finish", "grammage", "width", "invoice_no", "unit_price", "line_amount"]) });
    // §4.7: lamination defaults carry invoice no., item, unit price and amount, and split width / thickness.
    expect(validatePurchaseTableArgs({ preset: "lamination" }, NOW).columns).toEqual(["supplier", "invoice_at", "invoice_no", "item_code", "item_name", "finish", "width", "thickness", "quantity", "unit", "unit_price", "line_amount", "currency"]);
    expect(validatePurchaseTableArgs({ preset: "lamination", columns: ["מחיר", "עובי"] }, NOW).columns).toEqual(["unit_price", "thickness"]);
    expect(validatePurchaseTableArgs({ preset: "lamination", group_by: "supplier" }, NOW).group_by).toBe("supplier");
    expect(validatePurchaseTableArgs({ preset: "lamination", group_by: "none" }, NOW).group_by).toBeNull();
    expect(validatePurchaseTableArgs({ preset: "custom", supplier_code: 60305 }, NOW)).toMatchObject({ supplier_code: "60305", search_terms: [] });
  });
  it.each([
    [{ preset: "orders" }, "preset"],
    [{ preset: "custom" }, "search_terms"],
    [{ preset: "lamination", columns: ["סיסמה"] }, "unknown column"],
    [{ preset: "lamination", date_from: "2026-13-01" }, "YYYY-MM-DD"],
    [{ preset: "lamination", date_from: "2026-05-01", date_to: "2026-01-01" }, "after"],
    [{ preset: "lamination", group_by: "customer" }, "group_by"],
    [{ preset: "lamination", sql: "select 1" }, "unknown arguments"],
    [{ preset: "lamination", supplier_code: "מנוי" }, "numeric"],
    [{ preset: "lamination", date_from: "2010-01-01", date_to: "2026-12-09" }, "3660"],
  ])("rejects %j", (args, hint) => {
    try {
      validatePurchaseTableArgs(args as Record<string, unknown>, NOW);
      throw new Error("expected a rejection");
    } catch (error) {
      expect((error as Error).message).toBe("AI_TABLE_SPEC_INVALID");
      expect((error as { hint?: string }).hint).toContain(hint);
    }
  });
});

describe("purchase table run, sheets and model summary", () => {
  it("passes the spec to the invoice-lines RPC and never sums across units or currencies", async () => {
    mocks.lines.mockResolvedValue({ lines: [
      line(),
      line({ invoice_no: "1002", quantity: 500, line_amount: 250 }),
      line({ invoice_no: "1003", unit: "ק\"ג", quantity: 20, line_amount: 40 }),
      line({ invoice_no: "1004", currency: "EUR", quantity: 100, line_amount: 30 }),
      line({ invoice_no: "1005", unit: null, quantity: 7, line_amount: 9 }),
      line({ invoice_at: "2025-06-01", invoice_no: "900", item_name: "למינציה מבריק 25 מיקרון", quantity: 300, line_amount: 120 }),
    ], total_count: 6, truncated: false });
    const spec = validatePurchaseTableArgs({ preset: "lamination", date_from: "2025-01-01", date_to: "2026-12-09", group_by: "family_year" }, NOW);
    const result = await runPurchaseTable(spec);
    expect(mocks.lines).toHaveBeenCalledWith({ dateFrom: "2025-01-01", dateTo: "2026-12-09", searchTerms: ["למינציה", "laminat"], supplierCode: null, rowLimit: 2000 }, undefined);
    const matte2026 = result.annual!.filter((row) => row.finish === "מט" && row.year === "2026");
    expect(matte2026).toEqual(expect.arrayContaining([
      expect.objectContaining({ unit: "מטר", currency: "ILS", quantity: 1500, line_amount: 750, lines: 2, invoices: 2 }),
      expect.objectContaining({ unit: "ק\"ג", currency: "ILS", quantity: 20 }),
      expect.objectContaining({ unit: "מטר", currency: "EUR", quantity: 100, line_amount: 30 }),
      expect.objectContaining({ unit: null, quantity: null, lines_without_quantity: 1, line_amount: 9 }),
    ]));
    expect(result.annual!.find((row) => row.finish === "מבריק")).toMatchObject({ year: "2025", quantity: 300 });

    const summary = purchaseTableSummary(result);
    expect(summary).toMatchObject({ rowCount: 6, truncated: false, range: { from: "2025-01-01", to: "2026-12-09" } });
    // 6 lines of one supplier across 2 items: one supplier, not one per supplier × item row.
    expect(result.bySupplier.length).toBeGreaterThan(1);
    expect(summary.suppliers).toBe(1);
    expect(summary.quantityByUnit).toEqual(expect.arrayContaining([
      { unit: "מטר", quantity: 1900, lines: 4, linesWithoutQuantity: 0 },
      { unit: "יחידה חסרה", quantity: null, lines: 1, linesWithoutQuantity: 1 },
    ]));
    expect(summary.amountByCurrency).toEqual(expect.arrayContaining([{ currency: "ILS", amount: 919, lines: 5 }, { currency: "EUR", amount: 30, lines: 1 }]));
    expect(JSON.stringify(summary)).not.toContain("LAM-32"); // no rows reach the model

    const sheets = purchaseTableSheets(result);
    expect(sheets.map((sheet) => sheet.name)).toEqual(["פירוט שורות", "צריכה שנתית לפי משפחה", "סיכום לפי ספק"]);
    expect(sheets.every((sheet) => !sheet.note)).toBe(true); // row 1 is the header; caveats go to פרטים
    expect(sheets[0].columns.find((column) => column.key === "finish")?.label).toBe("גימור *");
    // R7: two currencies → each amount takes its row's currency and the totals come one row per currency
    // (xlsx currencyKey), never shekels plus euros.
    expect(sheets[0].columns.find((column) => column.key === "line_amount")).toMatchObject({ type: "money", currencyKey: "currency", sum: true });
    expect(sheets[0].columns.find((column) => column.key === "line_amount")?.currency).toBeUndefined();
    expect(sheets[0].rows[4]).toMatchObject({ unit: "יחידה חסרה", quantity: null });
    expect(purchaseTableWorkbook(result).details?.caveats?.join(" ")).toContain("נגזרו מתיאור הפריט");
  });
  it("paper preset drops lamination, film and non-print paper like the paper screen", async () => {
    mocks.lines.mockResolvedValue({ lines: [line({ item_name: "כרומו מט 170 גר" }), line({ item_name: "למינציה מט" }), line({ item_name: "נייר דבק 48 מ\"מ" })], total_count: 3, truncated: false });
    const result = await runPurchaseTable(validatePurchaseTableArgs({ preset: "paper" }, NOW));
    expect(result.lines.map((row) => row.family)).toEqual(["כרומו"]);
    expect(result.excludedLines).toBe(2);
    expect(purchaseTableWorkbook(result).details?.caveats?.join(" ")).toContain("הוצאו פריטי למינציה");
  });
  it("says when the RPC truncated the lines", async () => {
    mocks.lines.mockResolvedValue({ lines: [line()], total_count: 4100, truncated: true });
    const result = await runPurchaseTable(validatePurchaseTableArgs({ preset: "lamination" }, NOW));
    expect(purchaseTableSummary(result)).toMatchObject({ truncated: true, totalMatches: 4100 });
    expect(purchaseTableWorkbook(result).details?.caveats?.join(" ")).toContain("מתוך 4100");
  });
  it("groups an empty list to nothing", () => expect(groupFamilyYear([])).toEqual([]));
  it("normalizes RPC rows and rejects a malformed payload", () => {
    // RPC contract: numeric supplier_code / invoice_no, invoice_at as timestamptz (Israel business date).
    expect(normalizeProcurementLines({ lines: [{ invoice_at: "2026-01-31T22:30:00+00:00", supplier_code: 60305, invoice_no: 4412, quantity: "12", currency: " " }], total_count: 1 })).toMatchObject({ lines: [{ invoice_at: "2026-02-01", supplier_code: "60305", invoice_no: "4412", quantity: 12, currency: null }], truncated: false });
    expect(() => normalizeProcurementLines({ rows: [] })).toThrow("AI_TABLE_SOURCE_UNAVAILABLE");
  });
});

describe("build_purchase_table tool", () => {
  it("stores the spec for the caller, returns a summary to the model and the table for the browser", async () => {
    mocks.lines.mockResolvedValue({ lines: Array.from({ length: 60 }, (_, i) => line({ invoice_no: String(i) })), total_count: 60, truncated: false });
    const result = await purchaseTableTool.run({ preset: "lamination", date_from: "2026-01-01", date_to: "2026-12-09" }, { identity: OWNER });
    expect(mocks.save).toHaveBeenCalledWith({ ownerUserId: OWNER, kind: "purchase_table", spec: expect.objectContaining({ preset: "lamination", date_from: "2026-01-01" }) });
    expect(result.table).toMatchObject({ id: TABLE_ID, totalRows: 60, downloadUrl: `/api/admin/ai/tables/${TABLE_ID}?format=xlsx` });
    expect(result.table!.previewRows).toHaveLength(50);
    expect(result.data).toMatchObject({ rowCount: 60, table: { id: TABLE_ID, shownToUser: true } });
    expect(JSON.stringify(result.data)).not.toContain("previewRows");
  });
  it("returns a correctable hint for a bad spec without touching the DB, and needs a server identity", async () => {
    const result = await purchaseTableTool.run({ preset: "lamination", columns: ["password"] }, { identity: OWNER });
    expect(result.data).toMatchObject({ error: "AI_TABLE_SPEC_INVALID" });
    expect(mocks.lines).not.toHaveBeenCalled();
    await expect(purchaseTableTool.run({ preset: "lamination" })).rejects.toThrow("AI_TABLE_OWNER_REQUIRED");
  });
  it("is allowed for purchasing, including the download route", () => {
    expect(canUseAiTool("purchasing", "build_purchase_table")).toBe(true);
    expect(canUseAdminApi("purchasing", new Request(`https://x.test/api/admin/ai/tables/${TABLE_ID}?format=xlsx`))).toBe(true);
    expect(canUseAdminApi("purchasing", new Request(`https://x.test/api/admin/ai/tables/${TABLE_ID}`, { method: "POST" }))).toBe(false);
    expect(canUseAdminApi("sales", new Request(`https://x.test/api/admin/ai/tables/${TABLE_ID}`))).toBe(false);
  });
});

describe("table download re-runs the stored spec", () => {
  const storedPurchase = () => validatePurchaseTableArgs({ preset: "lamination", date_from: "2026-01-01", date_to: "2026-03-31" }, NOW) as unknown as Record<string, unknown>;
  it("refuses unknown and foreign tables and other formats (links no longer expire for their owner)", async () => {
    mocks.load.mockResolvedValueOnce({ status: "not_found" });
    expect(await buildTableDownload({ id: TABLE_ID, format: "xlsx", kind: "purchase_table", viewer: { id: OWNER } })).toEqual({ status: 404, error: "NOT_FOUND" });
    expect(await buildTableDownload({ id: TABLE_ID, format: "csv", kind: "purchase_table", viewer: { id: OWNER } })).toMatchObject({ status: 400 });
    expect(mocks.load).toHaveBeenCalledWith({ id: TABLE_ID, ownerUserId: OWNER, kind: "purchase_table" });
    expect(mocks.lines).not.toHaveBeenCalled();
  });
  it("builds the workbook from DB rows for the stored period", async () => {
    mocks.load.mockResolvedValue({ status: "ok", id: TABLE_ID, kind: "purchase_table", spec: storedPurchase(), createdAt: "2026-12-09T10:00:00Z" });
    mocks.lines.mockResolvedValue({ lines: [line()], total_count: 1, truncated: false });
    const download = await buildTableDownload({ id: TABLE_ID, format: "xlsx", kind: "purchase_table", viewer: { id: OWNER } });
    expect(mocks.lines).toHaveBeenCalledWith(expect.objectContaining({ dateFrom: "2026-01-01", dateTo: "2026-03-31" }), undefined);
    expect(download.status).toBe(200);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load((download as { body: Uint8Array }).body as unknown as ArrayBuffer);
    expect(book.worksheets.map((sheet) => sheet.name)).toEqual(["פירוט שורות", "סיכום לפי ספק", "פרטים"]);
    const sheet = book.worksheets[0];
    expect(sheet.getRow(1).values).toContain("סכום"); // header in row 1
    expect(sheet.getCell("L2").value).toBe(500); // סכום, a number
    expect(sheet.getColumn(12).numFmt).toContain("₪");
    expect(sheet.getCell("M2").value).toBe("ש״ח"); // currency codes read in Hebrew (§3.7 enums)
  });
  it("re-runs a sales activity list under the scope the user holds now", async () => {
    const spec = buildSalesActivitySpec({ dataset: "sales_activity", columns: ["event_at", "event_type", "customer_name", "raw_note"], filters: [{ column: "customer_name", op: "contains", value: "תג" }], limit: 20 }, "team")!;
    expect(spec.plan.limit).toBe(200);
    mocks.load.mockResolvedValue({ status: "ok", id: TABLE_ID, kind: "sales_activity", spec, createdAt: "2026-12-09T10:00:00Z" });
    mocks.salesQuery.mockResolvedValue({ rows: [{ event_at: "2026-11-03T09:00:00Z", event_type: "call", customer_name: "תג", raw_note: "דיברנו" }], scannedRows: 1, sourceTruncated: false, outputTruncated: false, freshness: null, source: "mart_sales_activity_scoped" });
    const download = await buildTableDownload({ id: TABLE_ID, format: "xlsx", kind: "sales_activity", viewer: { id: OWNER, canViewTeam: false } });
    expect(mocks.salesQuery).toHaveBeenCalledWith(spec.plan, { id: OWNER, scope: "personal" }, undefined);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load((download as { body: Uint8Array }).body as unknown as ArrayBuffer);
    expect(book.worksheets[0].name).toBe("פעילויות");
    // §3.7: row 1 is the header (the note moved to the פרטים sheet), so the first row of data is row 2.
    expect(book.worksheets[0].getCell("B2").value).toBe("שיחה");
    expect(book.worksheets.at(-1)?.name).toBe("פרטים");
  });
  it("only row listings become sales tables", () => {
    expect(isSalesListingPlan({ dataset: "sales_activity", columns: ["event_at"] })).toBe(true);
    expect(isSalesListingPlan({ dataset: "sales_activity", groupBy: ["customer_name"], measures: [{ op: "count" }] })).toBe(false);
  });
  it("hashes specs independent of key order", () => {
    expect(canonicalJson({ b: 1, a: [{ d: 2, c: 3 }] })).toBe('{"a":[{"c":3,"d":2}],"b":1}');
    expect(specHash("purchase_table", { a: 1, b: 2 })).toBe(specHash("purchase_table", { b: 2, a: 1 }));
    expect(specHash("purchase_table", { a: 1 })).not.toBe(specHash("sales_activity", { a: 1 }));
  });
});

describe("purchase-table fixes for Hila (§4.7)", () => {
  it("lamination keeps lamination items only, even when the supplier name matched (BRD-350 drops out)", async () => {
    mocks.lines.mockResolvedValue({ lines: [
      line(),
      line({ invoice_no: "2001", item_code: "BRD-350", item_name: "קרטון BRD 350 גר 70x100", supplier_name: "למינציה בע\"מ", unit: "גיליון", quantity: 1000, line_amount: 2000 }),
    ], total_count: 2, truncated: false });
    const result = await runPurchaseTable(validatePurchaseTableArgs({ preset: "lamination" }, NOW));
    expect(result.lines.map((row) => row.item_code)).toEqual(["LAM-32"]);
    expect(result.excludedLines).toBe(1);
    expect(purchaseTableSummary(result)).toMatchObject({ excludedNonLaminationLines: 1 });
  });
  it("marks custom lines found only through the supplier's name", async () => {
    mocks.lines.mockResolvedValue({ lines: [line({ supplier_name: "גטר", item_name: "פילם 25" }), line({ item_name: "גטר מט 30 מיקרון" })], total_count: 2, truncated: false });
    const result = await runPurchaseTable(validatePurchaseTableArgs({ preset: "custom", search_terms: ["גטר"] }, NOW));
    expect(result.lines.map((row) => row.matched_by)).toEqual(["התאמה לפי ספק", null]);
  });
  it("splits width, thickness and grammage", () => {
    expect(deriveThickness("למינציה מט 32 מיקרון 35 ס\"מ")).toBe(32);
    expect(deriveWidth("למינציה מט 32 מיקרון 35 ס\"מ")).toBe("35 ס״מ");
    expect(deriveGrammage("כרומו מט 170 גר 70x100")).toBe(170);
    expect(deriveWidth("כרומו מט 170 גר 70x100")).toBe("70×100");
    expect(deriveGrammage("למינציה 32 מיקרון")).toBeNull();
  });
  it("adds a supplier summary with weighted average and latest price, never across units or currencies", async () => {
    mocks.lines.mockResolvedValue({ lines: [
      line({ invoice_at: "2026-01-10", quantity: 1000, unit_price: 0.5, line_amount: 500 }),
      line({ invoice_at: "2026-03-10", invoice_no: "1009", quantity: 1000, unit_price: 0.6, line_amount: 600 }),
      line({ invoice_at: "2026-02-10", invoice_no: "1010", currency: "EUR", quantity: 100, unit_price: 0.3, line_amount: 30 }),
    ], total_count: 3, truncated: false });
    const result = await runPurchaseTable(validatePurchaseTableArgs({ preset: "lamination", group_by: "supplier" }, NOW));
    const ils = result.grouped!.find((row) => row.currency === "ILS")!;
    expect(ils).toMatchObject({ lines: 2, quantity: 2000, line_amount: 1100, avg_price: 0.55, latest_price: 0.6, latest_at: "2026-03-10" });
    expect(result.grouped!.find((row) => row.currency === "EUR")).toMatchObject({ lines: 1, line_amount: 30 });
    const artifact = purchaseTableArtifact(result, { id: TABLE_ID });
    expect(artifact).toMatchObject({ kind: "purchase_summary", totals: { lines: 3 } }); // mixed currency: no money total
    expect(artifact.expiresAt).toBeUndefined();
    expect(artifact.followups?.length).toBeGreaterThan(0);
  });
});
