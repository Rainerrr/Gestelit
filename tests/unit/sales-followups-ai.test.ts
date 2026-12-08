import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "./helpers/fake-supabase";

const state = vi.hoisted(() => ({ fake: null as null | ReturnType<typeof import("./helpers/fake-supabase").createFakeSupabase> }));
vi.mock("@/lib/supabase/client", () => ({ createServiceSupabase: () => state.fake!.client }));

import { fetchOpenSalesFollowUps } from "@/lib/data/sales-followups";
import { compactOpenFollowUps } from "@/lib/data/sales-chat";

const row = (id: string, patch: Record<string, unknown>) => ({
  id, sales_user_id: "rep-a", salesperson: "נציג א", customer_name: `לקוח ${id}`, customer_code: 1, local_client_id: null,
  event_type: "meeting", event_at: "2026-12-01T08:00:00Z", next_action_date: "2026-12-09", ai_next_action: "לשלוח הצעה",
  ai_summary: null, raw_note: "פגישה", status: "open", ...patch,
});

describe("AI follow-up summary without the 89-day look-back (S4)", () => {
  beforeEach(() => {
    state.fake = createFakeSupabase({
      sales_activity_logs: [
        row("ancient", { event_at: "2026-03-01T08:00:00Z", next_action_date: "2026-11-20" }),
        row("yesterday", { event_at: "2026-12-08T08:00:00Z", next_action_date: "2026-12-08", status: "follow_up" }),
        row("today", { next_action_date: "2026-12-09" }),
        row("upcoming", { next_action_date: "2026-12-15" }),
        row("done", { next_action_date: "2026-12-01", status: "done" }),
        row("no-date", { next_action_date: null }),
        row("other-rep", { sales_user_id: "rep-b", salesperson: "נציג ב", next_action_date: "2026-12-01" }),
      ],
    });
  });

  it("includes old activities whose follow-up is still open, and nothing closed", async () => {
    const result = await fetchOpenSalesFollowUps({ salesUserId: "rep-a", today: "2026-12-09" });
    expect(result.rows.map((item) => [item.id, item.follow_up_state])).toEqual(
      expect.arrayContaining([["ancient", "overdue"], ["yesterday", "overdue"], ["today", "today"], ["upcoming", "upcoming"]]),
    );
    expect(result.rows.map((item) => item.id)).not.toEqual(expect.arrayContaining(["done"]));
    expect(result.rows.some((item) => ["done", "no-date", "other-rep"].includes(item.id))).toBe(false);
    expect(result).toMatchObject({ total: 4, overdue: 2, dueToday: 1 });
  });

  it("team scope lists every rep and names the salesperson", async () => {
    const result = await fetchOpenSalesFollowUps({ salesUserId: null, today: "2026-12-09" });
    const compact = compactOpenFollowUps(result, true);
    expect(compact.total).toBe(5);
    expect(compact.rows.find((item) => item.customerName === "לקוח other-rep")).toMatchObject({ salesperson: "נציג ב", state: "overdue" });
  });

  it("personal payload carries dates and next steps but no other salesperson", async () => {
    const compact = compactOpenFollowUps(await fetchOpenSalesFollowUps({ salesUserId: "rep-a", today: "2026-12-09" }), false);
    const ancient = compact.rows.find((item) => item.customerName === "לקוח ancient")!;
    expect(ancient).toEqual({ customerName: "לקוח ancient", followUpDate: "2026-11-20", state: "overdue", loggedAt: "2026-03-01T08:00:00Z", nextAction: "לשלוח הצעה" });
    expect(compact).toMatchObject({ today: "2026-12-09", overdue: 2, dueToday: 1, listed: 4 });
  });
});
