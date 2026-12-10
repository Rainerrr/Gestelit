import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Round-2 fixes for the ✦ AI experience (admin UX spec §1.9, §3.7, §4.6, §6.10):
 * no English headers, internal columns dropped, debt by age as buckets, sales period comparison as a 2-row table,
 * the team board per rep (same columns and totals as /sales/team), per-job gross vs net, d.m.yyyy in filenames and
 * the פרטים sheet, family × year over five years with a traceable detail sheet, and the last purchase line.
 */
const mocks = vi.hoisted(() => ({ summary: vi.fn(), lines: vi.fn() }));
vi.mock("@/lib/data/sales-team-summary", () => ({ fetchSalesTeamSummary: mocks.summary }));
vi.mock("@/lib/ai/tables/procurement-lines", () => ({ fetchProcurementInvoiceLines: mocks.lines }));

import { buildTable, kindForTool, shouldAttach, tableArtifact, genericWorkbook, genericSpec } from "@/lib/ai/tables/registry";
import { fieldLabel, inferColumns, isReadableHeader, toXlsxColumns } from "@/lib/ai/tables/columns";
import { tableFilename } from "@/lib/ai/tables/download";
import { comparisonRows, salesComparisonPeriods, shiftPeriod } from "@/lib/ai/tools/sales-compare-tool";
import { jobTimeRows } from "@/lib/ai/tools/production-tools";
import { boardRangeFromPlan, boardRow, lastDays, parseStoredSalesSpec, runSalesActivityTable, salesActivityArtifact, salesActivitySheets } from "@/lib/ai/tables/sales-activity-table";
import { detailColumnKeys, purchaseTableSheets, purchaseTableSummary, purchaseTableView, runPurchaseTable, validatePurchaseTableArgs } from "@/lib/ai/tables/purchase-table";
import { askContextLine } from "@/components/sales/ai/ask-sheet";

const NOW = new Date("2026-12-10T10:00:00Z");

/** Every key a tool may return, plus keys nobody labelled: the headers must all be Hebrew. */
const workOrder = {
  bina_id: "x1", work_order_id: 91040, customer_name: "דפוס כהן", customer_code: 12, title: "קטלוג", customer_order_ref: "PO-77",
  status_code: "3", status_text: "חדשה", bina_quantity: 500, created_at: "2026-12-01T08:00:00Z", received_at: "2026-12-02T08:00:00Z",
  due_at: "2026-12-20", synced_at: "2026-12-09T20:52:00Z", gestelit_job_id: null, gestelit_job_number: null, gestelit_due_date: null,
  gestelit_item_count: 0, gestelit_planned_quantity: null, gestelit_completed_good: null, bina_production_row_count: 4, link_status: "not_imported",
  some_new_field: "x", another_one: 3,
};

describe("no raw English headers (§1.9 kill list, §3.7 enums)", () => {
  it("release candidates: Hebrew labels only, internal codes, counts and the creation stamp dropped", () => {
    const table = buildTable("get_new_bina_job_candidates", {}, [workOrder, { ...workOrder, work_order_id: 91041 }])!;
    const keys = table.columns.map((column) => column.key);
    // R7: the release decision reads first (state, delivery date), the order ref and receipt date after.
    expect(keys).toEqual(["work_order_id", "customer_name", "title", "due_at", "status_text", "bina_quantity", "customer_order_ref", "received_at"]);
    expect(table.columns.find((column) => column.key === "customer_order_ref")?.label).toBe("הזמנת לקוח");
    for (const column of table.columns) expect(isReadableHeader(column.label), column.label).toBe(true);
  });
  it("purchase by item: first/last invoice date and unknown-quantity lines read in Hebrew", () => {
    const table = buildTable("get_procurement_analysis", { search: "קרטון" }, { items: [{ item_code: "BRD-350", item_name: "קרטון ביצוע 350", unit: "יח׳", currency: "ILS", invoice_count: 2, line_count: 4, quantity: 1000, line_amount: 9460, unknown_quantity_lines: 1, first_invoice_date: "2026-02-01", last_invoice_date: "2026-11-18", supplier_count: 2, weird_key: 1 }] })!;
    const labels = Object.fromEntries(table.columns.map((column) => [column.key, column.label]));
    expect(labels).toMatchObject({ first_invoice_date: "חשבונית ראשונה", last_invoice_date: "חשבונית אחרונה", unknown_quantity_lines: "שורות בלי כמות" });
    expect(labels.weird_key).toBeUndefined();
  });
  it("every tool → kind mapping yields readable headers, whatever extra keys the rows carry", () => {
    const extra = { snake_case_key: 1, mysteryField: "a", nested: { inner_key: 2 } };
    const cases: Array<[string, Record<string, unknown>, unknown]> = [
      ["get_new_bina_job_candidates", {}, [{ ...workOrder, ...extra }]],
      ["get_late_or_risky_work_orders", {}, [{ ...workOrder, ...extra }]],
      ["get_open_debts", {}, { rows: [{ party_name: "כהן", kind: "customer_invoice", party_type: "customer", document_no: 5, open_amount: 10, currency: "ILS", aging_bucket: "1-30", ...extra }] }],
      ["get_sales_invoice_summary", {}, [{ invoice_no: 7, customer_name: "כהן", total_amount: 100, paid_flag: 0, ...extra }]],
      ["get_production_table", { view: "sessions" }, { rows: [{ started_at: "2026-12-01T06:00:00Z", job_number: "91040", station_name: "CD5", gross_hours: 8, net_hours: 6, ...extra }] }],
      ["get_production_table", { view: "job_time" }, { rows: [{ job_number: "91040", station_list: "CD5", sessions: 2, gross_hours: 8, net_hours: 6, net_share: 0.75, ...extra }] }],
      ["get_procurement_analysis", {}, { suppliers: [{ supplier_name: "נוי", supplier_role: "raw_material", currency: "ILS", line_amount: 5, ...extra }] }],
      ["get_landed_costs", {}, { files: [{ reference: "IMP-1", total_tons: 2, estimated: { total_ils: 1, odd_key: 2 }, ...extra }] }],
      ["build_sales_activity_table", { mode: "by_salesperson" }, { rows: [{ salesperson: "דנה", activities: 3, call: 1, meeting: 1, email: 1, won: 1, lost: 0, win_rate: 1, ...extra }] }],
      ["get_sales_period_comparison", {}, { rows: [{ period: "1.12.2026–10.12.2026", invoice_count: 3, subtotal: 1, total_amount: 2, currency: "ILS", change_pct: -0.5, ...extra }] }],
      ["query_analytics", {}, { plan: { dataset: "finance", groupBy: ["currency", "finance_direction"], measures: [{ op: "sum", column: "open_amount" }] }, rows: [{ currency: "ILS", finance_direction: "receivable", m0: 3 }] }],
    ];
    for (const [tool, args, data] of cases) {
      const table = buildTable(tool, args, data);
      expect(table, tool).not.toBeNull();
      for (const column of [...table!.columns, ...(table!.preview?.columns ?? [])]) expect(isReadableHeader(column.label), `${tool}: ${column.label}`).toBe(true);
    }
  });
  it("fieldLabel never invents an English label; inferColumns drops what it cannot name", () => {
    expect(fieldLabel("status_code")).toBeNull();
    expect(fieldLabel("customer_name")).toBe("לקוח");
    expect(inferColumns([{ bina_production_row_count: 3, gestelit_item_count: 1, status_code: "2", foo_bar: 1, customer_name: "כהן" }]).map((column) => column.key)).toEqual(["customer_name"]);
  });
});

describe("debt by age (§6.7, B7)", () => {
  const debt = (over: Record<string, unknown>) => ({ party_name: "כהן", kind: "customer_invoice", party_type: "customer", document_no: 1, due_at: "2026-11-01", open_amount: 100, total_amount: 100, currency: "ILS", paid_status: "open_inferred", aging_bucket: "1-30", ...over });
  it("the dock shows the buckets with totals; the file and page keep every invoice; the party reads לקוח", () => {
    const rows = [debt({}), debt({ aging_bucket: "90+", open_amount: 50 }), debt({ aging_bucket: "שוטף", open_amount: 20 }), debt({ aging_bucket: "1-30", open_amount: 30, party_name: "גרפיקה" })];
    const table = buildTable("get_open_debts", { party_type: "customer", view: "aging" }, { rows })!;
    expect(table.title).toBe("חוב לקוחות לפי גיל חוב");
    expect(table.rows).toHaveLength(4); // the invoices: file + table page
    expect(table.columns.find((column) => column.key === "party_name")?.label).toBe("לקוח");
    expect(table.preview?.rows.map((row) => row.aging_bucket)).toEqual(["שוטף", "1–30", "90+"]);
    expect(table.preview?.rows.find((row) => row.aging_bucket === "1–30")).toMatchObject({ invoice_count: 2, open_amount: 130 });
    const artifact = tableArtifact(table, { id: "t1" });
    expect(artifact.columns.map((column) => column.label)).toEqual(["גיל חוב", "חשבוניות", "יתרה פתוחה"]);
    expect(artifact.totals).toMatchObject({ invoice_count: 4, open_amount: 200 });
    expect(artifact.note).toContain("4 השורות");
    expect(table.summaries.map((sheet) => sheet.name)).toEqual(["סיכום לפי לקוח", "סיכום לפי גיל חוב"]);
  });
  it("a plain open-debts list keeps the invoice table", () => {
    expect(buildTable("get_open_debts", {}, { rows: [debt({})] })!.preview).toBeNull();
  });
});

describe("sales this month vs last month (§4.4 היום, A3/A8)", () => {
  it("defaults to month-to-date vs the same days of last month, clamped to short months", () => {
    expect(salesComparisonPeriods({}, NOW)).toMatchObject({ current: { from: "2026-12-01", to: "2026-12-10" }, previous: { from: "2026-11-01", to: "2026-11-10" } });
    expect(shiftPeriod("2026-03-01", "2026-03-31", "previous_period")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(shiftPeriod("2026-01-01", "2026-01-10", "previous_period")).toEqual({ from: "2025-12-01", to: "2025-12-10" });
    expect(shiftPeriod("2026-12-01", "2026-12-10", "previous_year")).toEqual({ from: "2025-12-01", to: "2025-12-10" });
  });
  it("two rows in ₪ with the change, a ready headline, and a table even for 2 rows (no totals across periods)", () => {
    const periods = salesComparisonPeriods({}, NOW);
    const { rows, headline } = comparisonRows(periods, { invoice_count: 3, subtotal: 27310.26, total_amount: 31953, complete: true }, { invoice_count: 4, subtotal: 62157, total_amount: 72724, complete: true });
    expect(rows[0]).toMatchObject({ period: "1.12.2026–10.12.2026", currency: "ILS", change_pct: -0.561 });
    expect(headline).toMatch(/^מכירות 1\.12\.2026–10\.12\.2026: 31,953 ₪ מול 72,724 ₪ \(−56%\)$/);
    expect(kindForTool("get_sales_period_comparison")).toBe("sales_periods");
    const table = buildTable("get_sales_period_comparison", {}, { rows })!;
    expect(shouldAttach(table, false)).toBe(true);
    expect(table.totals).toBeNull();
    expect(table.columns.map((column) => column.label)).toEqual(["תקופה", "חשבוניות", "לפני מע״מ", "כולל מע״מ", "שינוי מול הקודמת"]);
  });
});

describe("team board per rep (§6.10, A4) for admin and the sales manager", () => {
  const rep = (name: string, activities: number) => ({
    sales_user_id: name, name, is_active: true, activities,
    by_type: { sale: 0, meeting: 1, call: activities - 2, lead: 0, follow_up: 0, email: 1 },
    by_outcome: { talked: 0, no_answer: 0, meeting_set: 1, quote_sent: 1, won: 1, lost: 1 },
    overdue_follow_ups: 2, quotes: null, contact: null, invoiced: [{ currency: "ILS", total_amount: 1000, invoice_count: 2 }],
  });
  beforeEach(() => {
    mocks.summary.mockReset();
    mocks.summary.mockResolvedValue({ reps: [rep("דנה", 50), rep("רון", 42)], totals: { ...rep("סה״כ", 92) }, complete: true, period: {} });
  });
  it("a board row carries the board's columns", () => {
    expect(boardRow(rep("דנה", 50) as never)).toMatchObject({ salesperson: "דנה", activities: 50, call: 48, meeting: 1, email: 1, meeting_set: 1, quote_sent: 1, won: 1, lost: 1, win_rate: 0.5, invoiced_amount: 1000, invoice_count: 2, overdue: 2 });
  });
  it("30 days = the board's month (today included): 11.11–10.12", () => {
    expect(lastDays(30, NOW)).toEqual({ from: "2026-11-11", to: "2026-12-10" });
  });
  it("a team plan per salesperson over a date range becomes the board; other plans do not", () => {
    const plan = { dataset: "sales_activity", groupBy: ["salesperson"], measures: [{ op: "count" }], filters: [{ column: "event_at", op: "gte", value: "2026-11-11" }, { column: "event_at", op: "lte", value: "2026-12-10T23:59:59" }] };
    expect(boardRangeFromPlan(plan, "team", NOW)).toEqual({ from: "2026-11-11", to: "2026-12-10" });
    expect(boardRangeFromPlan(plan, "personal", NOW)).toBeNull();
    expect(boardRangeFromPlan({ ...plan, filters: [...plan.filters, { column: "customer_name", op: "contains", value: "כהן" }] }, "team", NOW)).toBeNull();
    expect(boardRangeFromPlan({ ...plan, groupBy: ["customer_name"] }, "team", NOW)).toBeNull();
  });
  it("the board table: totals equal the board, Excel sums the columns, and team access is re-checked on re-run", async () => {
    const spec = parseStoredSalesSpec({ v: 2, board: { from: "2026-11-11", to: "2026-12-10" }, scope: "team" });
    const result = await runSalesActivityTable(spec, { id: "u1", canViewTeam: true });
    const artifact = salesActivityArtifact(result, { id: "t1" });
    expect(artifact.title).toBe("פעילות לפי נציג · 11.11.2026–10.12.2026");
    expect(artifact.totals?.activities).toBe(92);
    expect(artifact.columns.map((column) => column.label)).toEqual(expect.arrayContaining(["נציג", "פעילויות", "שיחות", "פגישות", "מיילים", "נסגרו", "לא נסגרו", "אחוז זכייה", "חזרות באיחור"]));
    expect(salesActivitySheets(result)[0].columns.find((column) => column.key === "activities")?.sum).toBe(true);
    await expect(runSalesActivityTable(spec, { id: "u1", canViewTeam: false })).rejects.toThrow("AI_TABLE_FORBIDDEN");
    expect(() => parseStoredSalesSpec({ v: 2, board: { from: "2026-12-10", to: "2026-11-11" }, scope: "team" })).toThrow();
    expect(() => parseStoredSalesSpec({ v: 2, board: { from: "2026-11-11", to: "2026-12-10" }, scope: "personal" })).toThrow();
  });
  it("the admin tool returns the board for by_salesperson", async () => {
    const { runSalesActivityTableTool } = await import("@/lib/ai/tools/sales-table-tool");
    const result = await runSalesActivityTableTool({ mode: "by_salesperson", from: "2026-11-11", to: "2026-12-10" }, { identity: "u1", role: "admin" });
    expect(mocks.summary).toHaveBeenCalledTimes(1);
    expect((result.data as { totalActivities: number }).totalActivities).toBe(92);
    const table = buildTable("build_sales_activity_table", { mode: "by_salesperson" }, result.data)!;
    expect(table.totals?.activities).toBe(92);
    expect(table.columns.map((column) => column.key)).toEqual(expect.arrayContaining(["call", "meeting", "email", "won", "lost", "win_rate", "overdue"]));
    expect(table.summaries).toEqual([]);
  });
});

describe("per-job gross vs net (§6.6)", () => {
  it("sums the shifts per job with the net share", () => {
    const rows = jobTimeRows([
      { job_number: "91040", station_name: "CD5", started_at: "2026-12-02T06:00:00Z", gross_hours: 8, net_hours: 6, setup_hours: 1, stoppage_hours: 1, good: 100, scrap: 2 },
      { job_number: "91040", station_name: "קיפול", started_at: "2026-12-03T06:00:00Z", gross_hours: 4, net_hours: 3, setup_hours: 0.5, stoppage_hours: 0.5, good: 98, scrap: 0 },
      { job_number: "91041", station_name: "CD5", started_at: "2026-12-01T06:00:00Z", gross_hours: 2, net_hours: 0, setup_hours: 2, stoppage_hours: 0, good: 0, scrap: 0 },
    ]);
    expect(rows[0]).toMatchObject({ job_number: "91040", sessions: 2, gross_hours: 12, net_hours: 9, net_share: 0.75, station_list: "CD5, קיפול", good: 198 });
    expect(rows[1]).toMatchObject({ job_number: "91041", net_share: 0 });
    expect(kindForTool("get_production_table", { view: "job_time" })).toBe("job_time");
  });
});

describe("one date format (§1.8, §3.7)", () => {
  it("filenames are '{area} {from}–{to}.xlsx' in d.m.yyyy, the period never twice", () => {
    expect(tableFilename("נוכחות ושעות · 1.12.2026–10.12.2026", "1.12.2026–10.12.2026")).toBe("נוכחות ושעות 1.12.2026–10.12.2026.xlsx");
    expect(tableFilename("רכש למינציה", "1.1.2026–9.12.2026")).toBe("רכש למינציה 1.1.2026–9.12.2026.xlsx");
  });
  it("titles and the פרטים range and filters use d.m.yyyy", () => {
    const table = buildTable("get_labour_table", { view: "worker_day", from: "2026-12-01", to: "2026-12-10" }, { rows: [{ work_date: "2026-12-01", worker_name: "דנה", gross_hours: 8, net_hours: 7 }] })!;
    expect(table.title).toBe("נוכחות ושעות · 1.12.2026–10.12.2026");
    const book = genericWorkbook(table, genericSpec("labour_day", "get_labour_table", { view: "worker_day", from: "2026-12-01", to: "2026-12-10" }));
    expect(book.details?.range).toBe("1.12.2026–10.12.2026");
    expect(book.details?.filters).toEqual(expect.arrayContaining([["מתאריך", "1.12.2026"], ["עד תאריך", "10.12.2026"]]));
  });
});

describe("mixed currencies in Excel (R7)", () => {
  it("money takes each row's currency and totals one row per currency", () => {
    const columns = toXlsxColumns([{ key: "line_amount", label: "סכום", type: "money", sum: true }, { key: "currency", label: "מטבע" }], { currency: "mixed" });
    expect(columns[0]).toMatchObject({ type: "money", currencyKey: "currency", sum: true });
    // Without a currency column there is nothing to split by: no total.
    expect(toXlsxColumns([{ key: "line_amount", label: "סכום", type: "money", sum: true }], { currency: "mixed" })[0].sum).toBeUndefined();
  });
});

describe("purchase tables (§4.7, R6)", () => {
  const line = (over: Record<string, unknown> = {}) => ({ invoice_at: "2026-11-18", supplier_code: "77", supplier_name: "נוי למינציה", invoice_no: "3111", item_code: "BRD-350", item_name: "קרטון ביצוע 350", quantity: 100, unit: "יח׳", unit_price: 9.46, line_amount: 946, currency: "ILS", ...over });
  it("family × year defaults to five calendar years; a requested start is kept", () => {
    expect(validatePurchaseTableArgs({ preset: "paper", group_by: "family_year" }, NOW)).toMatchObject({ date_from: "2022-01-01", date_to: "2026-12-10" });
    expect(validatePurchaseTableArgs({ preset: "paper", group_by: "family_year", date_from: "2025-01-01" }, NOW).date_from).toBe("2025-01-01");
    expect(validatePurchaseTableArgs({ preset: "paper" }, NOW).date_from).toBe("2026-01-01");
  });
  it("the detail sheet always traces to the invoice line; year is a number; the page opens on the answer's table", async () => {
    mocks.lines.mockResolvedValue({ lines: [line({ item_name: "כרומו מט 170 גר", invoice_at: "2025-03-01" }), line({ item_name: "כרומו מט 170 גר", currency: "USD", line_amount: 2689.5 })], total_count: 2, truncated: false });
    const spec = validatePurchaseTableArgs({ preset: "paper", group_by: "family_year", columns: ["משפחה", "משקל (גרם)", "כמות", "סכום", "מטבע"] }, NOW);
    expect(detailColumnKeys(spec)).toEqual(expect.arrayContaining(["invoice_at", "supplier", "invoice_no", "item_name", "quantity", "unit", "unit_price", "line_amount", "currency", "family", "grammage"]));
    const result = await runPurchaseTable(spec);
    expect(result.range.note).toContain("חמש שנים");
    const sheets = purchaseTableSheets(result);
    expect(sheets[0].columns.map((column) => column.key)).toEqual(expect.arrayContaining(["invoice_at", "supplier", "invoice_no", "item_name", "unit_price"]));
    const annual = sheets.find((sheet) => sheet.name === "צריכה שנתית לפי משפחה")!;
    expect(annual.rows.map((row) => row.year)).toEqual(expect.arrayContaining([2026, 2025]));
    expect(annual.columns.find((column) => column.key === "year")?.type).toBeUndefined(); // General: "2026", not "2,026"
    const view = purchaseTableView(result, { id: "t1" });
    expect(view.kind).toBe("purchase_summary");
    expect(view.rows).toHaveLength(2); // the family × year rows the answer showed, not the line sheet
  });
  it("the model gets the newest lines for 'when did we last buy X'", async () => {
    mocks.lines.mockResolvedValue({ lines: [line(), line({ invoice_at: "2026-10-02", supplier_name: "גטר", unit_price: 9.9, invoice_no: "880" })], total_count: 2, truncated: false });
    const result = await runPurchaseTable(validatePurchaseTableArgs({ preset: "custom", search_terms: ["קרטון ביצוע 350"], date_from: "2024-01-01" }, NOW));
    expect(purchaseTableSummary(result).latestLines[0]).toMatchObject({ date: "2026-11-18", supplier: "נוי למינציה", invoiceNo: "3111", unitPrice: 9.46, currency: "ILS" });
  });
});

describe("sales ask sheet header (§4.3 context line)", () => {
  it("names the screen and the scope", () => {
    expect(askContextLine("/sales/team", "team")).toBe("צוות");
    expect(askContextLine("/sales", "personal")).toBe("היום · שלי");
  });
});

describe("BINA stage words", () => {
  it("drop the numeric prefix in AI tables", async () => {
    const { normalizeCell } = await import("@/lib/ai/tables/columns");
    expect(normalizeCell("status_text", "3 . גרפיקה")).toBe("גרפיקה");
    expect(normalizeCell("status_text", "חדשה")).toBe("חדשה");
  });
});
