import { beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";

/** P7 (admin spec §4.6): any list a tool gathers → a table with a finance-grade Excel, re-run on download. Fakes only. */
const mocks = vi.hoisted(() => ({ save: vi.fn(), load: vi.fn(), runTool: vi.fn(), session: vi.fn() }));
vi.mock("@/lib/ai/tables/store", async (original) => ({
  ...(await original<typeof import("@/lib/ai/tables/store")>()),
  saveTableExport: mocks.save,
  loadTableExport: mocks.load,
}));
vi.mock("@/lib/auth/portal-session", () => ({ getPortalSessionUser: mocks.session }));
vi.mock("@/lib/ai/tools/bina-tools", () => ({ runAiTool: mocks.runTool }));

import { buildTable, genericSpec, kindForTool, parseGenericSpec, shouldAttach, tableArtifact, tableSummaryForModel, genericWorkbook, hasTableIntent } from "@/lib/ai/tables/registry";
import { attachTable } from "@/lib/ai/tables/attach";
import { buildTableDownload } from "@/lib/ai/tables/download";
import { computeTotals, inferColumns, normalizeCell, singleCurrency } from "@/lib/ai/tables/columns";
import { buildWorkbookBuffer } from "@/lib/export/xlsx";
import { CUSTOMER_DEBT_CAVEAT_HE } from "@/lib/ai/finance-caveats";

const OWNER = "11111111-1111-4111-8111-111111111111";
const TABLE_ID = "22222222-2222-4222-8222-222222222222";

const debt = (over: Record<string, unknown> = {}) => ({
  bina_id: "x1", kind: "customer_invoice", party_type: "customer", party_name: "דפוס כהן", document_no: "5001",
  document_at: "2026-10-01", due_at: "2026-11-01", total_amount: 1200, open_amount: 1200, currency: "ILS",
  paid_status: "open_inferred", aging_bucket: "31-60", overdue_days: 38, risk_score: 7, synced_at: "2026-12-09T10:00:00Z", ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.save.mockResolvedValue({ id: TABLE_ID });
  mocks.session.mockResolvedValue({ id: OWNER, portal_role: "admin" });
});

describe("table kinds per area", () => {
  it.each([
    ["get_production_table", { view: "jobs" }, "jobs"],
    ["get_production_table", { view: "sessions" }, "sessions"],
    ["get_production_table", { view: "floor_reports" }, "floor_reports"],
    ["get_late_or_risky_work_orders", {}, "work_orders_risk"],
    ["get_new_bina_job_candidates", {}, "release_candidates"],
    ["get_open_debts", {}, "open_debts"],
    ["get_supplier_aging", {}, "debt_aging"],
    ["get_sales_invoice_summary", {}, "sales_invoices"],
    ["build_sales_activity_table", { mode: "by_salesperson" }, "sales_activity"],
    ["get_delivery_status", {}, "deliveries"],
    ["get_procurement_analysis", {}, "supplier_summary"],
    ["get_procurement_analysis", { search: "למינציה" }, "purchase_summary"],
    ["get_landed_costs", {}, "landed_costs"],
    ["get_labour_table", { view: "worker_day" }, "labour_day"],
    ["get_labour_table", { view: "job_cost" }, "labour_job_cost"],
    ["query_analytics", { dataset: "finance" }, "analytics"],
  ])("%s %j → %s", (tool, args, kind) => expect(kindForTool(tool, args)).toBe(kind));
  it("leaves the purchase table and non-list tools alone", () => {
    expect(kindForTool("build_purchase_table")).toBeNull();
    expect(kindForTool("draft_supplier_escalation_message")).toBeNull();
    expect(kindForTool("get_bina_sync_health")).toBeNull();
  });
  it("recognises table requests in Hebrew", () => {
    expect(hasTableIntent("רשימה לגבייה באקסל")).toBe(true);
    expect(hasTableIntent("טבלת פעילות לפי איש מכירות")).toBe(true);
    expect(hasTableIntent("למה העבודה באיחור?")).toBe(false);
  });
});

describe("buildTable: Hebrew columns, enum words, R7-safe totals", () => {
  it("open debts: curated columns, internal fields dropped, totals in one currency, estimate caveat, summary sheets", () => {
    const table = buildTable("get_open_debts", {}, { rows: [debt(), debt({ document_no: "5002", party_name: "גרפיקה", open_amount: 800.5, aging_bucket: "90+" })] })!;
    expect(table.kind).toBe("open_debts");
    expect(table.columns.map((column) => column.key)).not.toContain("risk_score");
    expect(table.columns.map((column) => column.key)).not.toContain("synced_at");
    expect(table.columns.map((column) => column.key)).not.toContain("bina_id");
    expect(buildTable("get_open_debts", {}, { rows: [debt({ related_work_order_id: 91018 })] })!.columns.find((column) => column.key === "related_work_order_id")).toMatchObject({ label: "פק״ע", type: "id" });
    expect(table.columns.find((column) => column.key === "open_amount")).toMatchObject({ label: "יתרה פתוחה", type: "money", sum: true, currency: "ILS" });
    // R1: no internal "צד"/"קוד" columns; "סוג", "תשלום" and "מטבע" only when the rows differ; sorted by party.
    expect(table.columns.map((column) => column.key)).not.toEqual(expect.arrayContaining(["party_type"]));
    expect(table.columns.map((column) => column.key)).not.toContain("kind");
    expect(table.columns.map((column) => column.key)).not.toContain("paid_status");
    expect(table.rows.map((row) => row.party_name)).toEqual(["גרפיקה", "דפוס כהן"]);
    const mixed = buildTable("get_open_debts", {}, { rows: [debt(), debt({ kind: "debt", party_type: "supplier", paid_status: "open" })] })!;
    expect(mixed.rows[0]).toMatchObject({ kind: "חשבונית לקוח", paid_status: "פתוח (הערכה)" });
    expect(table.totals).toMatchObject({ open_amount: 2000.5, total_amount: 2400 });
    expect(table.caveat).toContain(CUSTOMER_DEBT_CAVEAT_HE);
    expect(table.summaries.map((sheet) => sheet.name)).toEqual(["סיכום לפי לקוח", "סיכום לפי גיל חוב"]);
    expect(table.followups).toContain("רשימה לגבייה לפי לקוח (הערכה)");
  });
  it("never sums money across currencies", () => {
    const table = buildTable("get_open_debts", {}, { rows: [debt(), debt({ currency: "USD", open_amount: 10 })] })!;
    expect(table.currency).toBe("mixed");
    expect(table.totals?.open_amount).toBeUndefined();
    expect(computeTotals([{ q: 1 }, { q: 2 }], [{ key: "q", label: "כמות", type: "decimal", sum: true }], { unit: "mixed" })).toEqual({ q: 3 });
  });
  it("unknown stays empty, never 0; booleans become words", () => {
    expect(normalizeCell("open_amount", null)).toBeNull();
    expect(normalizeCell("x", true)).toBe("כן");
    expect(singleCurrency([{ currency: "₪" }, { currency: "ILS" }])).toBe("mixed");
    expect(singleCurrency([{ currency: "ILS" }, { currency: null }])).toBe("ILS");
  });
  it("infers any other list (landed costs with nested estimate / final)", () => {
    const table = buildTable("get_landed_costs", {}, { files: [{ id: "f", reference: "IMP-7", supplier_name: "Sappi", total_tons: 25, estimated: { total_ils: 100000, per_ton_ils: 4000 }, final: { total_ils: null, per_ton_ils: null } }] })!;
    expect(table.columns.map((column) => column.label)).toEqual(expect.arrayContaining(["תיק", "ספק", "טונות", "הערכה · עלות כוללת (₪)", "הערכה · עלות לטון (₪)"]));
    expect(table.rows[0]["final.total_ils"]).toBeUndefined();
    // Unknown keys never become English headers (§1.9): they are dropped; known ones keep their types.
    expect(inferColumns([{ a_b: 1, when: "2026-01-02" }])).toEqual([]);
    expect(inferColumns([{ quantity: 1, invoice_at: "2026-01-02" }]).map((column) => column.type)).toEqual(["decimal", "date"]);
  });
  it("analytics: groupBy + measures become labelled columns", () => {
    const table = buildTable("query_analytics", { dataset: "finance" }, { plan: { groupBy: ["party_name", "currency"], measures: [{ op: "sum", column: "open_amount" }] }, rows: [{ party_name: "א", currency: "ILS", m0: 5 }] })!;
    expect(table.columns.map((column) => column.label)).toEqual(["שם", "מטבע", "סה״כ יתרה פתוחה"]);
  });
  it("sales activity by salesperson: counts summed (the dashboard total)", () => {
    const table = buildTable("build_sales_activity_table", { mode: "by_salesperson" }, { rows: [{ salesperson: "דנה", count: 60 }, { salesperson: "יוסי", count: 42 }] })!;
    expect(table.totals).toEqual({ count: 102 });
    expect(table.title).toBe("פעילות מכירה לפי איש מכירות");
  });
});

describe("attach (when to attach, what the model sees)", () => {
  const rows = Array.from({ length: 40 }, (_, index) => debt({ document_no: String(6000 + index) }));
  it("attaches lists of ≥5 rows, or any rows for a table request; the model gets a summary, the browser the rows", async () => {
    expect(shouldAttach(buildTable("get_open_debts", {}, { rows: rows.slice(0, 3) }), false)).toBe(false);
    expect(shouldAttach(buildTable("get_open_debts", {}, { rows: rows.slice(0, 3) }), true)).toBe(true);
    const result = await attachTable("get_open_debts", { search: "כהן" }, { name: "get_open_debts", data: { rows }, rowCount: 40, sources: ["mart_bina_finance_transactions"] }, { identity: OWNER, tableIntent: false });
    expect(mocks.save).toHaveBeenCalledWith({ ownerUserId: OWNER, kind: "purchase_table", spec: { v: 2, table: "open_debts", tool: "get_open_debts", args: { search: "כהן" } } });
    expect(result.table).toMatchObject({ id: TABLE_ID, kind: "open_debts", totalRows: 40, downloadUrl: `/api/admin/ai/tables/${TABLE_ID}?format=xlsx` });
    expect(result.table!.expiresAt).toBeUndefined();
    expect(result.table!.note).toContain("הנתונים מתעדכנים בכל הורדה");
    const modelData = result.data as { table: { shownToUser: boolean }; sampleRows: unknown[] };
    expect(modelData.table.shownToUser).toBe(true);
    expect(modelData.sampleRows).toHaveLength(20);
  });
  it("never breaks the answer when saving fails", async () => {
    mocks.save.mockRejectedValueOnce(new Error("AI_TABLE_SAVE_FAILED"));
    const input = { name: "get_open_debts", data: { rows }, rowCount: 40, sources: [] };
    expect(await attachTable("get_open_debts", {}, input, { identity: OWNER, tableIntent: true })).toBe(input);
  });
  it("model summary carries counts and totals, never the download link", () => {
    const table = buildTable("get_open_debts", {}, { rows })!;
    const summary = tableSummaryForModel(table, tableArtifact(table, { id: TABLE_ID }));
    expect(JSON.stringify(summary)).not.toContain("downloadUrl");
    expect(summary.table.rowCount).toBe(40);
  });
});

describe("stored generic specs and the download", () => {
  it("parses only consistent specs", () => {
    const spec = genericSpec("open_debts", "get_open_debts", { search: "x" });
    expect(parseGenericSpec(spec as never)).toEqual(spec);
    expect(parseGenericSpec({ ...spec, table: "jobs" })).toBeNull(); // kind must match the tool
    expect(parseGenericSpec({ ...spec, v: 1 })).toBeNull();
  });
  it("re-runs the tool for the owner with the current role, at the table row cap, and writes פירוט → סיכומים → פרטים", async () => {
    mocks.load.mockResolvedValue({ status: "ok", id: TABLE_ID, kind: "purchase_table", spec: genericSpec("open_debts", "get_open_debts", { search: "כהן" }), createdAt: null });
    mocks.runTool.mockResolvedValue({ name: "get_open_debts", data: { rows: [debt(), debt({ document_no: "5003" })] }, rowCount: 2, sources: [] });
    const download = await buildTableDownload({ id: TABLE_ID, format: "xlsx", kind: "purchase_table", viewer: { id: OWNER } });
    expect(mocks.runTool).toHaveBeenCalledWith("get_open_debts", { search: "כהן" }, expect.objectContaining({ identity: OWNER, role: "admin", maxRows: 500, noAttach: true }));
    expect(download.status).toBe(200);
    // §3.7: "{area} {search?} {from}–{to}.xlsx" in d.m.yyyy (no range here: today's date).
    expect((download as { filename: string }).filename).toMatch(/^חשבוניות פתוחות כהן \d{1,2}\.\d{1,2}\.\d{4}\.xlsx$/);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load((download as { body: Uint8Array }).body as unknown as ArrayBuffer);
    expect(book.worksheets.map((sheet) => sheet.name)).toEqual(["פירוט", "סיכום לפי לקוח", "סיכום לפי גיל חוב", "פרטים"]);
    const detail = book.worksheets[0];
    expect(detail.getRow(1).values).toContain("יתרה פתוחה");
    expect(detail.views[0]).toMatchObject({ rightToLeft: true });
    const amountColumn = (detail.getRow(1).values as unknown[]).indexOf("יתרה פתוחה");
    expect(detail.getCell(2, amountColumn).value).toBe(1200);
    expect(detail.getColumn(amountColumn).numFmt).toContain("₪");
    const totalsRow = detail.getRow(4);
    expect(JSON.stringify(totalsRow.getCell(amountColumn).value)).toContain("SUBTOTAL(109");
  });
  it("refuses a tool the CURRENT role may not use (a demoted user)", async () => {
    mocks.session.mockResolvedValue({ id: OWNER, portal_role: "purchasing" });
    mocks.load.mockResolvedValue({ status: "ok", id: TABLE_ID, kind: "purchase_table", spec: genericSpec("jobs", "get_production_table", { view: "jobs" }), createdAt: null });
    expect(await buildTableDownload({ id: TABLE_ID, format: "xlsx", kind: "purchase_table", viewer: { id: OWNER } })).toEqual({ status: 403, error: "FORBIDDEN" });
    expect(mocks.runTool).not.toHaveBeenCalled();
  });
  it("the details sheet states the filters in Hebrew and the caveats", async () => {
    const table = buildTable("get_open_debts", {}, { rows: [debt()] })!;
    const spec = genericWorkbook(table, genericSpec("open_debts", "get_open_debts", { search: "כהן", from: "2026-01-01" }), { generatedBy: "הילה" });
    expect(spec.details).toMatchObject({ title: "חשבוניות פתוחות", generatedBy: "הילה", rowCount: 1 });
    expect(spec.details?.filters).toEqual(expect.arrayContaining([["חיפוש", "כהן"], ["מתאריך", "1.1.2026"]]));
    expect(spec.details?.caveats?.join(" ")).toContain(CUSTOMER_DEBT_CAVEAT_HE);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load((await buildWorkbookBuffer(spec)) as unknown as ArrayBuffer);
    expect(book.worksheets.at(-1)?.name).toBe("פרטים");
  });
});
