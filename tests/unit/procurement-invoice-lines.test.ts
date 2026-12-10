import { readFileSync } from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import { afterEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({ createServiceSupabase: () => ({ rpc: mocks.rpc, from: mocks.from }) }));
import { fetchProcurementInvoiceLines, fetchProcurementScreen } from "@/lib/data/operations";
import { clearMemoryCache } from "@/lib/server/memory-cache";
import { hebrewQuarterLabel, israelInvoiceDate } from "@/lib/procurement/quarter";
import { qwertyToHebrew } from "@/lib/search/hebrew";
import { buildProcurementWorkbook, type ProcurementExportData } from "@/lib/procurement/export";
import { POST as syncPost } from "@/app/api/bina/sync/route";

afterEach(() => { clearMemoryCache(); vi.clearAllMocks(); vi.unstubAllEnvs(); });
const ok = (data: unknown) => ({ abortSignal: async () => ({ data, error: null }) });
const line = {
  invoice_at: "2026-10-12T00:00:00+00:00", invoice_no: 12345, supplier_code: 5001, supplier_name: "נוי", item_code: "LAM-M",
  item_name: "למינציה מט", unit: "מטר", quantity: 1200, unit_price: 0.42, line_amount: 504, currency: "ILS",
};
const migration = readFileSync(path.resolve(__dirname, "../../supabase/migrations/20261211121000_procurement_invoice_lines_rpc.sql"), "utf8");
const store = readFileSync(path.resolve(__dirname, "../../supabase/migrations/20261211120000_procurement_invoice_lines_store.sql"), "utf8");

describe("quarter labels in words (B3)", () => {
  it("names each quarter by its ordinal and year", () => {
    expect(hebrewQuarterLabel("2026-01-01")).toBe("רבעון ראשון 2026");
    expect(hebrewQuarterLabel("2026-04-01")).toBe("רבעון שני 2026");
    expect(hebrewQuarterLabel("2026-07-01")).toBe("רבעון שלישי 2026");
    expect(hebrewQuarterLabel("2026-10-01")).toBe("רבעון רביעי 2026");
    expect(hebrewQuarterLabel("not a date")).toBe("not a date");
  });
  it("shows invoice dates on the Israel calendar", () => {
    expect(israelInvoiceDate("2026-10-12T00:00:00+00:00")).toBe("12.10.2026");
    expect(israelInvoiceDate("2026-10-12T22:30:00Z")).toBe("13.10.2026");
    expect(israelInvoiceDate(null)).toBe("");
  });
});

describe("invoice lines data layer", () => {
  it("sends the exact RPC contract: OR terms, supplier code as text, row limit", async () => {
    mocks.rpc.mockImplementation(() => ok({ lines: [line], total_count: 1, truncated: false }));
    const result = await fetchProcurementInvoiceLines({ from: "2026-01-01", to: "2026-12-09", searchTerms: [" למינציה ", "", "למינציה", "כרומו"], supplierCode: 5001, rowLimit: 99999 });
    expect(mocks.rpc).toHaveBeenCalledWith("get_procurement_invoice_lines", { date_from: "2026-01-01", date_to: "2026-12-09", search_terms: ["למינציה", "כרומו"], supplier_code: "5001", row_limit: 5000 });
    expect(result.lines[0].invoice_no).toBe(12345);
    await fetchProcurementInvoiceLines({ from: "2026-01-01", to: "2026-12-09" });
    expect(mocks.rpc.mock.calls[1][1]).toMatchObject({ search_terms: null, supplier_code: null, row_limit: 2000 });
    await expect(fetchProcurementInvoiceLines({ from: "2026-03-01", to: "2026-02-01" })).rejects.toThrow("INVALID_DATE_RANGE");
  });
  it("adds lines to the screen only when a search is set, using the keyboard-layout retry term", async () => {
    mocks.rpc.mockImplementation((name: string, args: Record<string, unknown>) => {
      if (name === "get_procurement_invoice_lines") return ok({ lines: [], total_count: 0, truncated: false });
      return ok({ sourceRows: 0, coverage: { matchedInvoiceLines: args.search_text === qwertyToHebrew("ndhr") ? 3 : 0 } });
    });
    const plain = await fetchProcurementScreen({ from: "2026-01-01", to: "2026-12-09" }, { includeLines: "when_searching" });
    expect(plain.invoiceLines).toBeNull();
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual(["get_procurement_analysis"]);
    mocks.rpc.mockClear();
    const searched = await fetchProcurementScreen({ from: "2026-01-01", to: "2026-12-09", search: "ndhr" }, { includeLines: "when_searching" });
    expect(searched.invoiceLines).toEqual({ lines: [], total_count: 0, truncated: false });
    const lineCalls = mocks.rpc.mock.calls.filter(([name]) => name === "get_procurement_invoice_lines").map(([, args]) => args.search_terms);
    expect(lineCalls).toEqual([["ndhr"], [qwertyToHebrew("ndhr")]]);
  });
});

describe("Excel export (B3, xlsx contract §3.7)", () => {
  const quarter = { quarter: "2026-10-01", item_code: "LAM-M", item_name: "למינציה מט", unit: "מטר", currency: "ILS", supplier_code: 5001, supplier_name: "נוי", supplier_role: null, line_count: 1, quantity: 1200, line_amount: 504, weighted_unit_price: 0.42 };
  const data: ProcurementExportData = {
    from: "2026-01-01", to: "2026-12-09", sourceRows: 1, coverage: { excludedNonFinancialLines: 0 },
    quarters: [quarter], items: [], suppliers: [{ supplier_code: 5001, supplier_name: "נוי", supplier_role: null, origin_region: null, currency: "ILS", invoice_count: 1, line_count: 1, line_amount: 504 }],
    appliedFilters: { search: "למינציה" }, invoiceLines: { lines: [line], total_count: 2500, truncated: true },
  };
  it("puts the line detail first with the header in row 1, real dates, typed money and a SUBTOTAL total", async () => {
    const book = await buildProcurementWorkbook(data);
    expect(book.worksheets.map((s) => s.name)).toEqual(["פירוט שורות", "סיכום לפי ספק", "סיכום רבעוני", "פרטים"]);
    const lines = book.getWorksheet("פירוט שורות")!;
    expect(lines.getRow(1).values).toContain("מספר חשבונית");
    expect(lines.getRow(2).getCell(1).value).toBeInstanceOf(Date);
    expect(lines.getRow(2).values).toEqual(expect.arrayContaining(["12345", "למינציה מט", 0.42, 504]));
    expect(lines.getColumn(10).numFmt).toBe('#,##0.00 "₪"');
    expect(JSON.stringify(lines.getRow(3).getCell(10).value)).toContain("SUBTOTAL(109");
    expect(lines.autoFilter).toBeTruthy();
    const details = book.getWorksheet("פרטים")!;
    const detailText = JSON.stringify(details.getSheetValues());
    expect(detailText).toContain("תוצאה חלקית");
    expect(detailText).toContain("למינציה");
    const quarters = book.getWorksheet("סיכום רבעוני")!;
    expect(quarters.getRow(1).values).toEqual(expect.arrayContaining(["סכום · רבעון רביעי 2026"]));
    // no ISO timestamp or internal column anywhere
    for (const sheet of book.worksheets) expect(JSON.stringify(sheet.getRow(1).values)).not.toMatch(/oldest_sync|חותמת/);
    // round-trips as a real xlsx
    const reread = new ExcelJS.Workbook();
    await reread.xlsx.load(await book.xlsx.writeBuffer());
    expect(reread.worksheets).toHaveLength(4);
  });
  it("never sums lines in different currencies", async () => {
    const book = await buildProcurementWorkbook({ ...data, invoiceLines: { lines: [line, { ...line, currency: "USD", line_amount: 10 }], total_count: 2, truncated: false } });
    const lines = book.getWorksheet("פירוט שורות")!;
    expect(lines.getRow(1).values).toContain("מטבע");
    // One סה״כ row per currency (R7): the quantity (one unit) once, each amount only over its own currency's rows.
    expect(lines.getRow(4).getCell(1).value).toBe("סה״כ ₪ (שורה אחת)");
    expect(lines.getRow(5).getCell(1).value).toBe("סה״כ $ (שורה אחת)");
    expect(JSON.stringify(lines.getRow(4).getCell(7).value)).toContain("SUBTOTAL(109");
    expect((lines.getRow(4).getCell(10).value as { formula: string }).formula).toContain('="ש״ח"');
    expect((lines.getRow(5).getCell(10).value as { formula: string }).formula).toContain('="דולר"');
    expect(lines.getRow(3).getCell(10).numFmt).toBe('#,##0.00 "$"');
  });
});

describe("persisted lines refresh after a BINA sync (B6)", () => {
  const request = (tables: Record<string, unknown[]>) => new Request("http://local/api/bina/sync", {
    method: "POST", headers: { "X-Sync-Key": "test-key", "Content-Type": "application/json" },
    body: JSON.stringify({ synced_at: "2026-12-09T10:00:00Z", tables }),
  });
  const stubDb = () => {
    mocks.from.mockImplementation(() => ({
      insert: () => Object.assign(Promise.resolve({ error: null }), { select: () => ({ single: async () => ({ data: null, error: null }) }) }),
    }));
    mocks.rpc.mockImplementation(async (name: string) => name === "sync_bina_changed_rows"
      ? { data: { changed: 1 }, error: null }
      : { data: { rows: 10, durationMs: 5 }, error: null });
  };
  it("refreshes when supplier-invoice rows changed", async () => {
    vi.stubEnv("BINA_SYNC_KEY", "test-key");
    stubDb();
    const response = await syncPost(request({ HeshSapakNigrar: [{ bina_id: "1", data: {} }] }));
    expect(response.status).toBe(200);
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual(["sync_bina_changed_rows", "refresh_procurement_invoice_lines"]);
    expect((await response.json()).procurementRefresh).toMatchObject({ ok: true, rows: 10 });
  });
  it("does not refresh for unrelated tables", async () => {
    vi.stubEnv("BINA_SYNC_KEY", "test-key");
    stubDb();
    const response = await syncPost(request({ DFHazmRashi: [{ bina_id: "1", data: {} }] }));
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual(["sync_bina_changed_rows"]);
    expect((await response.json()).procurementRefresh).toBeNull();
  });
});

describe("migrations (contract shared with the AI export tool)", () => {
  it("keeps the invoice-lines RPC name, signature and output keys", () => {
    expect(migration).toContain("CREATE OR REPLACE FUNCTION public.get_procurement_invoice_lines(date_from date, date_to date, search_terms text[] DEFAULT NULL, supplier_code text DEFAULT NULL, row_limit int DEFAULT 2000)");
    for (const key of ["invoice_at", "invoice_no", "supplier_code", "supplier_name", "item_code", "item_name", "unit", "quantity", "unit_price", "line_amount", "currency"])
      expect(migration).toContain(`'${key}',`);
    expect(migration).toMatch(/'total_count',[\s\S]*'truncated',/);
    expect(migration).toMatch(/get_procurement_invoice_lines[\s\S]*SECURITY DEFINER/);
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.get_procurement_invoice_lines(date,date,text[],text,integer) FROM PUBLIC,anon,authenticated;");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.get_procurement_invoice_lines(date,date,text[],text,integer) TO service_role;");
  });
  it("reads the persisted lines and keeps the store private", () => {
    expect(migration).not.toMatch(/FROM public\.mart_procurement_invoice_lines(?!_mat)/);
    expect(store).toContain("REVOKE ALL ON public.mart_procurement_invoice_lines_mat FROM PUBLIC,anon,authenticated;");
    expect(store).toContain("REFRESH MATERIALIZED VIEW CONCURRENTLY public.mart_procurement_invoice_lines_mat");
    expect(store).toContain("gin_trgm_ops");
  });
});
