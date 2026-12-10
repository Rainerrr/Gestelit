import { describe, expect, it } from "vitest";
import { activityLinkFor, askSuggestions, periodFromQuestion, pickCustomer, tableCustomer, tableDaySpan } from "@/components/sales/ai/ai-suggestions";
import { filterJobsByDue, isDueThisWeek, jobHref, sortJobs, splitStageProgress } from "@/components/sales/jobs/jobs-columns";
import type { AiTableArtifact } from "@/lib/ai/tables/types";
import type { JobView } from "@/lib/sales/data/jobs";
import type { Hit } from "@/lib/sales/data/search";

const TODAY = "2026-12-09"; // Wednesday

const job = (id: number, patch: Partial<JobView>): JobView => ({
  bina_id: `b${id}`, work_order_id: id, customer_code: 7016, customer_name: "גליל דפוס", title: null, received_at: null,
  due_at: null, due_date: null, status_text: null, quantity: null, account_manager: null, floor_state: null, floor_station: null,
  planned_quantity: null, completed_good: null, last_delivery_no: null, last_delivery_at: null, is_open: true, is_late: null,
  is_due_today: null, synced_at: null, due: null, ...patch,
});

describe("jobs page helpers (spec §4.9)", () => {
  const rows = [
    job(3, { due_date: "2026-12-20", due: "upcoming" }),
    job(1, { due_date: "2026-12-07", due: "late" }),
    job(5, { due_date: null, due: null }),
    job(2, { due_date: TODAY, due: "today" }),
    job(4, { due_date: "2026-12-11", due: "upcoming" }),
    job(6, { due_date: "2026-12-01", due: null, is_open: false }),
  ];

  it("sorts open jobs by delivery ascending, late first, undated and shipped last", () => {
    expect(sortJobs(rows).map((row) => row.work_order_id)).toEqual([1, 2, 4, 3, 5, 6]);
  });

  it("filters by the due chips", () => {
    expect(filterJobsByDue(rows, "late", TODAY).map((row) => row.work_order_id)).toEqual([1]);
    expect(filterJobsByDue(rows, "today", TODAY).map((row) => row.work_order_id)).toEqual([2]);
    expect(filterJobsByDue(rows, "week", TODAY).map((row) => row.work_order_id).sort()).toEqual([2, 4]);
    expect(filterJobsByDue(rows, "open", TODAY)).toHaveLength(rows.length);
    expect(isDueThisWeek(rows[0], TODAY)).toBe(false);
  });

  it("links a job row to the customer's jobs section", () => {
    expect(jobHref({ customer_code: 7016 })).toBe("/sales/clients/bina%3A7016?seg=jobs#jobs");
    expect(jobHref({ customer_code: null })).toBeNull();
  });

  it("keeps the floor-stage progress count whole, apart from the station text", () => {
    expect(splitStageProgress("בייצור בתחנה אופסט, 0/100")).toEqual({ text: "בייצור בתחנה אופסט", progress: "0/100" });
    expect(splitStageProgress("בייצור בתחנה למינציה, 0/1,000")).toEqual({ text: "בייצור בתחנה למינציה", progress: "0/1,000" });
    expect(splitStageProgress("בייצור בתחנה דפוס, רחב, 1,250/12,000")).toEqual({ text: "בייצור בתחנה דפוס, רחב", progress: "1,250/12,000" });
    expect(splitStageProgress("הושלם בייצור, 2,500/2,500")).toEqual({ text: "הושלם בייצור", progress: "2,500/2,500" });
    expect(splitStageProgress("שוחרר לרצפה, ממתין בתחנה אופסט")).toEqual({ text: "שוחרר לרצפה, ממתין בתחנה אופסט", progress: null });
    expect(splitStageProgress("מתוכנן לשחרור לרצפה ב-15 בדצמבר 2026")).toEqual({ text: "מתוכנן לשחרור לרצפה ב-15 בדצמבר 2026", progress: null });
  });
});

const table = (patch: Partial<AiTableArtifact> = {}): AiTableArtifact => ({
  id: "t1",
  title: "פעילויות שנרשמו · תג",
  columns: [{ key: "event_at", label: "תאריך", type: "date" }, { key: "customer_name", label: "לקוח" }],
  previewRows: [
    { event_at: "2026-12-03T08:00:00Z", customer_name: "תג הפקות" },
    { event_at: "2026-12-08T09:00:00Z", customer_name: "תג הפקות" },
  ],
  totalRows: 2,
  downloadUrl: "/api/sales/ai/tables/t1?format=xlsx",
  ...patch,
});

describe("ask helpers (spec §4.10)", () => {
  it("gives managers the team chips and drops chips without data", () => {
    expect(askSuggestions({ isManager: true, scope: "team", customerName: null, jobNo: null })).toEqual([
      "מי לא דיווח היום?", "הצעות בלי תגובה בצוות", "אילו הצעות מחכות לתשובה?",
    ]);
    expect(askSuggestions({ isManager: false, scope: "personal", customerName: "תג", jobNo: 91040 })).toEqual([
      "מה רשמתי מול תג החודש?", "אילו הצעות מחכות לתשובה?", "איפה עבודה 91040?",
    ]);
  });

  it("reads the period from the question", () => {
    expect(periodFromQuestion("מה רשמתי מול תג החודש?", TODAY)).toEqual({ period: "custom", from: "2026-12-01", to: TODAY });
    expect(periodFromQuestion("מה עשיתי בחודש שעבר", TODAY)).toEqual({ period: "custom", from: "2026-11-01", to: "2026-11-30" });
    expect(periodFromQuestion("מה רשמתי בנובמבר", TODAY)).toEqual({ period: "custom", from: "2026-11-01", to: "2026-11-30" });
    expect(periodFromQuestion("השבוע", TODAY)).toEqual({ period: "custom", from: "2026-12-06", to: TODAY });
    expect(periodFromQuestion("מה היה אתמול", TODAY)).toEqual({ period: "yesterday" });
    expect(periodFromQuestion("מה עם הלקוח", TODAY)).toBeNull();
  });

  it("finds the table's customer and rows span", () => {
    expect(tableCustomer(table())).toEqual({ name: "תג הפקות", ambiguous: false });
    expect(tableCustomer(table({ previewRows: [{ customer_name: "א" }, { customer_name: "ב" }] }))).toEqual({ name: null, ambiguous: true });
    expect(tableCustomer(table({ previewRows: [] }))).toEqual({ name: "תג", ambiguous: false });
    expect(tableDaySpan(table())).toEqual({ from: "2026-12-03", to: "2026-12-08" });
    expect(tableDaySpan(table({ totalRows: 60 }))).toBeNull();
  });

  it("picks a customer by exact name or the only hit", () => {
    const hit = (name: string, ref: string) => ({ name, client_ref: ref } as Hit);
    expect(pickCustomer("תג הפקות", [hit("תג הפקות", "bina:1"), hit("תג הפקות בע״מ", "bina:2")])?.client_ref).toBe("bina:1");
    expect(pickCustomer("תג", [hit("תג א", "bina:1"), hit("תג ב", "bina:2")])).toBeNull();
    expect(pickCustomer("תג", [hit("תג א", "bina:1")])?.client_ref).toBe("bina:1");
  });

  it("builds the activity deep link with the AI chip params", () => {
    const href = activityLinkFor({ question: "מה רשמתי מול תג החודש?", scope: "personal", isManager: false, clientRef: "bina:6034", table: table(), today: TODAY });
    const url = new URL(href, "http://x");
    expect(url.pathname).toBe("/sales/activity");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      scope: "mine", client: "bina:6034", period: "custom", from: "2026-12-01", to: TODAY, from_ai: "1", q: "מה רשמתי מול תג החודש?",
    });
    const team = new URL(activityLinkFor({ question: "מה נרשם", scope: "team", isManager: true, table: table(), today: TODAY }), "http://x");
    expect(team.searchParams.get("scope")).toBe("team");
    expect(team.searchParams.get("from")).toBe("2026-12-03");
    expect(team.searchParams.has("client")).toBe(false);
  });
});
