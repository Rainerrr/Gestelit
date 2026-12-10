import { describe, expect, it } from "vitest";
import {
  activityHref,
  buildQueue,
  orderQueue,
  lateOrTodayJobs,
  loggedWithin30Days,
  loggerCounts,
  staleQuotes,
} from "@/components/sales/today/use-today-data";
import { invoicedText } from "@/components/sales/today/today-kpis";
import { israelDate, addDays } from "@/lib/sales/dates";
import type { FollowUpItem } from "@/lib/sales/data/followups";
import type { QuoteView } from "@/lib/sales/data/quotes";
import type { JobView } from "@/lib/sales/data/jobs";
import type { ActivitySummary } from "@/lib/sales/data/activity";

const followUp = (id: string, due: FollowUpItem["due"], dueDate: string): FollowUpItem => ({
  id, due, dueDate, clientRef: `bina:${id}`, customerName: id, customerCode: null, localClientId: null,
  note: null, type: "call", status: "follow_up", loggedAt: null, loggerId: null, loggerName: null,
});

const quote = (id: string, days: number, status = "sent"): QuoteView =>
  ({ id, days_waiting: days, is_stale: days >= 2, status, customer_name: id, sales_user_id: "u1" }) as unknown as QuoteView;

const job = (id: string, due: JobView["due"], dueDate: string | null): JobView =>
  ({ bina_id: id, due, due_date: dueDate, due_at: null }) as unknown as JobView;

describe("Today queue (spec §4.2)", () => {
  it("orders overdue (oldest first), then due today, then stale quotes (oldest first)", () => {
    const queue = buildQueue(
      [followUp("t1", "today", "2026-12-09"), followUp("l2", "late", "2026-12-08"), followUp("l1", "late", "2026-12-01"), followUp("u", "upcoming", "2026-12-20")],
      [quote("q-new", 2), quote("q-old", 9), quote("q-fresh", 1), quote("q-won", 12, "won")],
    );
    expect(queue.map((entry) => entry.item.id)).toEqual(["l1", "l2", "t1", "q-old", "q-new"]);
  });

  it("keeps only open quotes waiting at least 2 days", () => {
    expect(staleQuotes([quote("a", 1), quote("b", 3), quote("c", 5, "lost")]).map((q) => q.id)).toEqual(["b"]);
  });

  const lateFollowUps = (n: number) => Array.from({ length: n }, (_, i) => followUp(`l${i}`, "late", `2026-11-${String(i + 1).padStart(2, "0")}`));
  const ids = (items: ReturnType<typeof buildQueue>) => items.map((entry) => entry.item.id);

  const todayFollowUps = (n: number) => Array.from({ length: n }, (_, i) => followUp(`t${i}`, "today", "2026-12-09"));
  const firstEight = (items: ReturnType<typeof buildQueue>) => ids(orderQueue(items).slice(0, 8));

  it("collapsed queue keeps 2 due-today and 2 quote slots in the first 8 when overdue rows overflow", () => {
    const queue = buildQueue([...lateFollowUps(14), ...todayFollowUps(2)], [quote("q1", 9), quote("q2", 5), quote("q3", 3)]);
    expect(firstEight(queue)).toEqual(["l0", "l1", "l2", "l3", "t0", "t1", "q1", "q2"]);
  });

  it("the collapsed queue keeps kind order and holds only the visible rows", () => {
    const queue = buildQueue([...lateFollowUps(14), ...todayFollowUps(3)], [quote("q1", 9), quote("q2", 5), quote("q3", 3)]);
    expect(ids(orderQueue(queue))).toEqual(["l0", "l1", "l2", "l3", "t0", "t1", "q1", "q2"]);
  });

  it("collapsed queue gives unused slots back, overdue first", () => {
    expect(firstEight(buildQueue(lateFollowUps(12), [quote("q1", 4)]))).toEqual(["l0", "l1", "l2", "l3", "l4", "l5", "l6", "q1"]);
    expect(firstEight(buildQueue(lateFollowUps(2), Array.from({ length: 9 }, (_, i) => quote(`q${i}`, 20 - i)))))
      .toEqual(["l0", "l1", "q0", "q1", "q2", "q3", "q4", "q5"]);
    expect(firstEight(buildQueue(todayFollowUps(10), [quote("q1", 4)]))).toEqual(["t0", "t1", "t2", "t3", "t4", "t5", "t6", "q1"]);
    const short = buildQueue(lateFollowUps(5), [quote("q1", 4)]);
    expect(orderQueue(short)).toBe(short);
  });
});

describe("late jobs block", () => {
  it("keeps late then today jobs, oldest due date first", () => {
    const rows = lateOrTodayJobs([job("up", "upcoming", "2026-12-20"), job("today", "today", "2026-12-09"), job("late2", "late", "2026-12-07"), job("late1", "late", "2026-12-01"), job("none", null, null)]);
    expect(rows.map((row) => row.bina_id)).toEqual(["late1", "late2", "today"]);
  });
});

describe("per-rep counts", () => {
  const summary = {
    byLogger: {
      "11111111-1111-4111-8111-111111111111": { name: "רוני", count: 9, byType: {} },
      "22222222-2222-4222-8222-222222222222": { name: "שרה", count: 5, byType: {} },
      "33333333-3333-4333-8333-333333333333": { name: "דנה", count: 0, byType: {} },
      "משה": { name: "משה", count: 7, byType: {} },
    },
  } as unknown as ActivitySummary;

  it("sorts most first, drops zeros, links only real ids", () => {
    expect(loggerCounts(summary)).toEqual([
      { id: "11111111-1111-4111-8111-111111111111", name: "רוני", count: 9 },
      { id: null, name: "משה", count: 7 },
      { id: "22222222-2222-4222-8222-222222222222", name: "שרה", count: 5 },
    ]);
  });

  it("excludes the viewer", () => {
    expect(loggerCounts(summary, "11111111-1111-4111-8111-111111111111").map((rep) => rep.name)).toEqual(["משה", "שרה"]);
  });
});

describe("links and gates", () => {
  it("builds activity links with the team overdue filter", () => {
    expect(activityHref({ scope: "team", logger: "abc", status: "follow_up", due: "overdue", empty: null }))
      .toBe("/sales/activity?scope=team&logger=abc&status=follow_up&due=overdue");
    expect(activityHref({})).toBe("/sales/activity");
  });

  it("shows manager chips only after a report in the last 30 days", () => {
    const today = israelDate();
    expect(loggedWithin30Days(`${addDays(today, -29)}T09:00:00+02:00`)).toBe(true);
    expect(loggedWithin30Days(`${addDays(today, -40)}T09:00:00+02:00`)).toBe(false);
    expect(loggedWithin30Days(undefined)).toBe(false);
  });
});

describe("invoiced figure", () => {
  const data = (rows: { currency: string; total_amount: number | null; invoice_count: number }[]) =>
    ({ month: "2026-12-01", basis: "invoice_date", scope: "personal", rows, missing_amount_count: 0, coverage_from: null, latest_sync: null, profitability: "unavailable" }) as const;

  it("formats per currency, never summed, compact only on request", () => {
    const value = data([{ currency: "ILS", total_amount: 48210, invoice_count: 3 }, { currency: "USD", total_amount: 1200, invoice_count: 1 }]);
    expect(invoicedText({ ...value, rows: [...value.rows] }, false)).toMatch(/48,210.*₪.*·.*1,200/);
    expect(invoicedText({ ...value, rows: [...value.rows] }, true)).toMatch(/^48 אלף ₪ · /);
    expect(invoicedText(undefined, false)).toBeNull();
    expect(invoicedText({ ...data([]), rows: [] }, false)).toMatch(/0/);
  });
});
