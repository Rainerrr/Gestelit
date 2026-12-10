import { describe, expect, it } from "vitest";
import { statusEventSecondsInWindow } from "@/lib/data/admin-dashboard";
import { buildTable, genericSpec, genericWorkbook } from "@/lib/ai/tables/registry";
import { canUseAiTool } from "@/lib/auth/portal-policy";
import { fitColumns } from "@/components/sales/team/rep-table";

/** Round-1 ai-experience review fixes (admin UX spec §4.6–§4.8, kill list §1.9). */

describe("sessions: net time never exceeds the shift (labour SQL rule)", () => {
  const start = "2026-12-01T06:00:00Z";
  const end = "2026-12-01T10:00:00Z";
  const window = { startTs: Date.parse(start), endTs: Date.parse(end) };
  const now = Date.parse("2026-12-10T12:00:00Z");
  it("an event the close left open is clipped to the session end, not run to now", () => {
    expect(statusEventSecondsInWindow("2026-12-01T08:00:00Z", null, now, window)).toBe(2 * 3600);
    expect(statusEventSecondsInWindow("2026-12-01T08:00:00Z", null, now)).toBeGreaterThan(200 * 3600); // the old behaviour
  });
  it("events outside the window are clipped at both ends", () => {
    expect(statusEventSecondsInWindow("2026-12-01T05:00:00Z", "2026-12-01T07:00:00Z", now, window)).toBe(3600);
    expect(statusEventSecondsInWindow("2026-12-01T11:00:00Z", "2026-12-01T12:00:00Z", now, window)).toBe(0);
  });
});

describe("collection list (רשימה לגבייה): Hebrew columns only", () => {
  const row = (over: Record<string, unknown> = {}) => ({
    bina_id: "x1", kind: "customer_invoice", finance_direction: "receivable", party_type: "customer", party_code: 4001,
    party_name: "דפוס כהן", document_no: "5001", document_at: "2026-10-01", due_at: "2026-11-01", total_amount: 1200,
    open_amount: 1200, currency: null, paid_status: "open_inferred", aging_bucket: "31-60", overdue_days: 38,
    risk_reason: "overdue customer invoice", ...over,
  });
  const args = { party_type: "customer", overdue_only: true, limit: 200 };
  const table = buildTable("get_open_debts", args, { rows: [row(), row({ party_name: "גרפיקה", document_no: "5002" })] })!;
  it("drops English enums and internal columns", () => {
    const labels = table.columns.map((column) => column.label);
    expect(labels.join(" ")).not.toMatch(/[a-z]/i);
    for (const key of ["finance_direction", "risk_reason", "party_type", "party_code", "kind", "paid_status"]) expect(table.columns.map((column) => column.key)).not.toContain(key);
    expect(table.title).toBe("רשימה לגבייה");
  });
  it("summary sheets have no empty currency column", () => {
    for (const sheet of table.summaries) expect(sheet.columns.map((column) => column.label)).not.toContain("מטבע");
  });
  it("the פרטים sheet states the filters in Hebrew and never the row cap", () => {
    const filters = genericWorkbook(table, genericSpec("open_debts", "get_open_debts", args)).details?.filters ?? [];
    expect(filters).toEqual([["צד", "לקוחות"], ["רק מה שעבר פירעון", "כן"]]);
  });
});

describe("no mixed-unit totals on per-job columns (§1.9)", () => {
  it("late jobs total no good / scrap / target across jobs", () => {
    const table = buildTable("get_production_table", { view: "jobs", only_late: true }, { rows: [{ job_number: "1", good: 2000, planned: 3000, scrap: 10 }, { job_number: "2", good: 500, planned: 800, scrap: 4 }] })!;
    expect(table.totals?.good).toBeUndefined();
    expect(table.totals?.scrap).toBeUndefined();
  });
  it("sessions: no units total in the table or across stations in the summary sheet; hours still total", () => {
    const table = buildTable("get_production_table", { view: "sessions" }, { rows: [{ station_name: "כריכה", gross_hours: 2, net_hours: 1.5, good: 100, scrap: 2 }, { station_name: "חיתוך", gross_hours: 1, net_hours: 1, good: 40, scrap: 1 }] })!;
    expect(table.totals).toEqual({ gross_hours: 3, net_hours: 2.5 });
    const station = table.summaries[0];
    expect(station.columns.filter((column) => column.sum).map((column) => column.key)).toEqual(["__count", "gross_hours", "net_hours"]);
  });
  it("labour job cost keeps hours and money totals, not units", () => {
    const table = buildTable("get_labour_table", { view: "job_cost" }, { rows: [{ job_number: "1", gross_hours: 2, labour_cost: 100, good: 2000, scrap: 3 }, { job_number: "2", gross_hours: 1.5, labour_cost: 80, good: 12332, scrap: 1 }] })!;
    expect(table.totals).toMatchObject({ gross_hours: 3.5, labour_cost: 180 });
    expect(table.totals?.good).toBeUndefined();
    expect(table.totals?.scrap).toBeUndefined();
  });
});

describe("decision Q2: Hila gets the open-invoices tool, nothing more", () => {
  it("purchasing may use get_open_debts but not sales or labour tools", () => {
    expect(canUseAiTool("purchasing", "get_open_debts")).toBe(true);
    expect(canUseAiTool("purchasing", "get_labour_table")).toBe(false);
    expect(canUseAiTool("purchasing", "build_sales_activity_table")).toBe(false);
    expect(canUseAiTool("purchasing", "get_supplier_aging")).toBe(false);
  });
});

describe("team rep table fits its own width (the ✦ dock pushes the page)", () => {
  const columns = [
    { key: "name", header: "נציג", width: "auto" },
    { key: "activities", header: "פעילויות", width: 76 },
    { key: "call", header: "שיחות", width: 64, visibility: "hidden min-[1200px]:table-cell" },
    { key: "meeting", header: "פגישות", width: 64, visibility: "hidden min-[1200px]:table-cell" },
    { key: "email", header: "מיילים", width: 64, visibility: "hidden min-[1200px]:table-cell" },
    { key: "breakdown", header: "פילוח", width: 104, visibility: "table-cell min-[1200px]:hidden" },
    { key: "meeting_set", header: "פגישות שנקבעו", width: 76 },
    { key: "quote_sent", header: "הצעות", width: 64 },
    { key: "won", header: "נסגרו", width: 60 },
    { key: "lost", header: "לא נסגרו", width: 64 },
    { key: "winRate", header: "אחוז זכייה", width: 72 },
    { key: "invoiced", header: "חשבוניות", width: 112 },
    { key: "overdue", header: "באיחור", width: 64 },
  ] as Parameters<typeof fitColumns>[0];
  const keys = (width: number | null) => fitColumns(columns, width).map((column) => column.key);
  it("wide: the channel columns; first paint keeps the viewport classes", () => {
    expect(keys(1100)).toContain("call");
    expect(keys(1100)).not.toContain("breakdown");
    expect(keys(null)).toHaveLength(columns.length);
  });
  it("narrow (dock open at 1093): collapsed, low-priority columns dropped, the names keep ≥150px", () => {
    const fitted = fitColumns(columns, 589);
    expect(fitted.map((column) => column.key)).toEqual(expect.arrayContaining(["name", "activities", "breakdown", "won", "invoiced", "overdue"]));
    expect(fitted.reduce((sum, column) => sum + (typeof column.width === "number" ? column.width : 0), 0) + 150).toBeLessThanOrEqual(589);
  });
});
