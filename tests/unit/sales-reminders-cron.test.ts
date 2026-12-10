import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "./helpers/fake-supabase";

const state = vi.hoisted(() => ({ fake: null as null | ReturnType<typeof import("./helpers/fake-supabase").createFakeSupabase> }));
vi.mock("@/lib/supabase/client", () => ({ createServiceSupabase: () => state.fake!.client }));

import { buildFollowUpNotifications } from "@/lib/sales/followup-reminders";
import { runSalesFollowUpReminders, runSalesQuoteReminders, listSalesNotifications } from "@/lib/data/sales-notifications";
import { isAuthorizedCronRequest } from "@/lib/auth/cron";
import { POST as followUpCron } from "@/app/api/cron/sales-followup-reminders/route";
import { GET as quoteCron } from "@/app/api/cron/sales-quote-reminders/route";

const TODAY = "2026-12-09";
const activity = (id: string, patch: Record<string, unknown>) => ({
  id, sales_user_id: "rep-a", customer_name: "הבימה", customer_code: 9001, local_client_id: null,
  next_action_date: TODAY, ai_next_action: "לחזור עם מחיר", status: "follow_up", event_at: "2026-06-01T08:00:00Z", ...patch,
});

function seed() {
  state.fake = createFakeSupabase({
    sales_activity_logs: [
      activity("yesterday", { next_action_date: "2026-12-08" }),
      // Logged 6 months ago: the old 89-day look-back would have missed it.
      activity("old", { next_action_date: "2026-11-01", event_at: "2026-05-01T08:00:00Z" }),
      activity("today", { next_action_date: TODAY, sales_user_id: "rep-b" }),
      activity("future", { next_action_date: "2026-12-20" }),
      activity("done", { next_action_date: "2026-12-01", status: "done" }),
      activity("orphan", { next_action_date: "2026-12-01", sales_user_id: null }),
    ],
    sales_quotes_manual: [
      { id: "q-stale", sales_user_id: "rep-a", customer_name: "הבימה", quote_no: "501", client_ref: "bina:9001", status: "sent", sent_on: "2026-12-07", status_changed_at: "2026-12-07T09:00:00Z", snooze_until: null, last_reminded_on: null },
      { id: "q-fresh", sales_user_id: "rep-a", customer_name: "הבימה", quote_no: "502", client_ref: "bina:9001", status: "sent", sent_on: "2026-12-08", status_changed_at: "2026-12-08T09:00:00Z", snooze_until: null, last_reminded_on: null },
      { id: "q-won", sales_user_id: "rep-b", customer_name: "אחר", quote_no: "503", client_ref: "bina:9002", status: "won", sent_on: "2026-12-01", status_changed_at: "2026-12-03T09:00:00Z", snooze_until: null, last_reminded_on: null },
      { id: "q-repeat", sales_user_id: "rep-b", customer_name: "אחר", quote_no: "504", client_ref: "bina:9002", status: "sent", sent_on: "2026-11-30", status_changed_at: "2026-11-30T09:00:00Z", snooze_until: null, last_reminded_on: "2026-12-06" },
    ],
    sales_notifications: [],
  }, { sales_notifications: ["sales_user_id", "dedupe_key"] });
}

describe("follow-up reminder rule", () => {
  it("creates today/overdue reminders only for open, owned, due follow-ups", () => {
    const drafts = buildFollowUpNotifications([
      activity("a", { next_action_date: "2026-12-08" }),
      activity("b", { next_action_date: TODAY }),
      activity("c", { next_action_date: "2026-12-10" }),
      activity("d", { status: "won", next_action_date: "2026-12-01" }),
      activity("e", { next_action_date: null }),
    ] as never, TODAY);
    expect(drafts.map((draft) => [draft.ref_id, draft.type, draft.dedupe_key])).toEqual([
      ["a", "follow_up_overdue", "followup:a:2026-12-08:overdue"],
      ["b", "follow_up_due", "followup:b:2026-12-09:due"],
    ]);
    expect(drafts[0].title).toBe("פולואפ באיחור: הבימה");
    expect(drafts[0].link).toBe("/sales/clients/bina%3A9001");
  });
});

describe("morning cron idempotency", () => {
  beforeEach(seed);

  it("follow-up reminders: second run on the same day creates nothing", async () => {
    const first = await runSalesFollowUpReminders({ today: TODAY });
    expect(first).toMatchObject({ candidates: 3, created: 3 });
    const second = await runSalesFollowUpReminders({ today: TODAY });
    expect(second).toMatchObject({ candidates: 3, created: 0 });
    expect(state.fake!.tables.sales_notifications.map((row) => row.ref_id).sort()).toEqual(["old", "today", "yesterday"]);
    // The bell for rep A shows the follow-up set for yesterday and the six-month-old one.
    expect((await listSalesNotifications("rep-a")).unread).toBe(2);
  });

  it("the next morning, yesterday's 'today' reminder becomes an overdue one", async () => {
    await runSalesFollowUpReminders({ today: TODAY });
    await runSalesFollowUpReminders({ today: "2026-12-10" });
    const repB = state.fake!.tables.sales_notifications.filter((row) => row.sales_user_id === "rep-b");
    expect(repB.map((row) => [row.type, row.resolved_at ? "resolved" : "open"])).toEqual([
      ["follow_up_due", "resolved"],
      ["follow_up_overdue", "open"],
    ]);
  });

  it("quote digest follows the cadence and is idempotent", async () => {
    const first = await runSalesQuoteReminders({ today: TODAY });
    expect(first).toMatchObject({ candidates: 2, created: 2, reps: 2 });
    expect(state.fake!.tables.sales_notifications.map((row) => row.ref_id).sort()).toEqual(["q-repeat", "q-stale"]);
    expect(state.fake!.tables.sales_quotes_manual.find((row) => row.id === "q-stale")!.last_reminded_on).toBe(TODAY);
    const second = await runSalesQuoteReminders({ today: TODAY });
    expect(second).toMatchObject({ candidates: 0, created: 0 });
    expect(state.fake!.tables.sales_notifications).toHaveLength(2);
    // Two mornings later only the quote that became stale since then is due;
    // the reminded ones come back on day 3, replacing their older bell row.
    expect((await runSalesQuoteReminders({ today: "2026-12-11" })).candidates).toBe(1);
    expect((await runSalesQuoteReminders({ today: "2026-12-12" })).candidates).toBe(2);
    const stale = state.fake!.tables.sales_notifications.filter((row) => row.ref_id === "q-stale");
    expect(stale.map((row) => (row.resolved_at ? "resolved" : "open"))).toEqual(["resolved", "open"]);
  });
});

describe("cron route protection", () => {
  beforeEach(seed);
  const SECRET = "s".repeat(32);

  it("fails closed without a configured secret", () => {
    expect(isAuthorizedCronRequest(new Request("http://x", { headers: { authorization: `Bearer ${SECRET}` } }), undefined)).toBe(false);
    expect(isAuthorizedCronRequest(new Request("http://x", { headers: { authorization: "Bearer short" } }), "short")).toBe(false);
  });

  it("rejects a wrong or missing bearer and runs with the right one", async () => {
    vi.stubEnv("CRON_SECRET", SECRET);
    try {
      expect((await followUpCron(new Request("http://x/api/cron/sales-followup-reminders", { method: "POST" }))).status).toBe(401);
      expect((await quoteCron(new Request("http://x/api/cron/sales-quote-reminders", { headers: { authorization: "Bearer wrong" } }))).status).toBe(401);
      expect(state.fake!.tables.sales_notifications).toHaveLength(0);
      const response = await followUpCron(new Request("http://x/api/cron/sales-followup-reminders", { method: "POST", headers: { authorization: `Bearer ${SECRET}` } }));
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ ok: true });
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
