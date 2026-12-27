import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Call, RecordingState } from "./helpers/recording-supabase";

const state = vi.hoisted(() => ({
  queries: [], rpcs: [], tables: {}, rpc: {},
  user: { id: "11111111-1111-4111-8111-111111111111", full_name: "רוני כהן", scopes: ["sales_personal_view", "sales_activity_write"] as string[] },
}) as RecordingState & { user: { id: string; full_name: string; scopes: string[] } });
vi.mock("@/lib/supabase/client", async () => {
  const { recordingClient } = await import("./helpers/recording-supabase");
  return { createServiceSupabase: () => recordingClient(state) };
});
vi.mock("@/lib/auth/sales-session", () => ({
  requireSalesScope: async (scope: string) => {
    if (!state.user.scopes.includes(scope)) throw new Error("SALES_FORBIDDEN");
    return state.user;
  },
}));

import { rangeOf } from "./helpers/recording-supabase";
import { createSalesActivityForUser } from "@/lib/data/sales-log";
import { fetchSalesActivityFeed, summarizeSalesActivityRows } from "@/lib/data/sales-activity-feed";
import { salesActivityOutcome } from "@/lib/sales/quick-outcomes";
import { POST as postActivity } from "@/app/api/sales/activity/route";
import { GET as getActivities } from "@/app/api/sales/activities/route";

const ME = "11111111-1111-4111-8111-111111111111";
const FOLLOW_UP = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";

const savedRow = (extra: Record<string, unknown> = {}) => ({
  id: "new-1", sales_user_id: ME, event_type: "call", status: "open", customer_name: "גליל דפוס", customer_code: 7016,
  local_client_id: null, raw_note: "שוחחתי עם הלקוח.", metadata: {}, next_action_date: null, ...extra,
});

function reset() {
  state.queries = [];
  state.rpcs = [];
  state.rpc = {};
  state.user.scopes = ["sales_personal_view", "sales_activity_write"];
  state.tables = {
    sales_customer_directory: () => ({ data: { customer_code: 7016, local_client_id: null, customer_name: "גליל דפוס", account_manager_sales_user_id: OTHER } }),
    sales_activity_attachments: () => ({ data: [] }),
    sales_activity_logs: (calls) => ({ data: calls.some(([m]) => m === "gte") ? [] : [savedRow()] }),
    sales_notifications: () => ({ data: [] }),
  };
}

describe("resolves_activity_id on POST activity (spec §9)", () => {
  beforeEach(reset);
  const input = { event_type: "call" as const, customer_name: "x", customer_code: 7016, raw_note: "דיברתי", status: "open" as const };

  it("saves the report and closes the follow-up in one database call", async () => {
    state.rpc.create_sales_activity_resolving = () => ({ data: savedRow() });
    const activity = await createSalesActivityForUser({ id: ME, full_name: "רוני כהן" }, input, { resolvesActivityId: FOLLOW_UP });
    expect(activity.id).toBe("new-1");
    expect(state.rpcs).toHaveLength(1);
    const args = state.rpcs[0].args as { p_sales_user_id: string; p_resolves_activity_id: string; p_activity: Record<string, unknown> };
    expect(args.p_sales_user_id).toBe(ME);
    expect(args.p_resolves_activity_id).toBe(FOLLOW_UP);
    expect(args.p_activity).toMatchObject({ sales_user_id: ME, salesperson: "רוני כהן", customer_code: 7016, raw_note: "דיברתי" });
    expect((args.p_activity.metadata as Record<string, unknown>).resolvesActivityId).toBe(FOLLOW_UP);
    // No separate insert: the RPC did it.
    expect(state.queries.some((q) => q.table === "sales_activity_logs" && q.calls.some((c) => c[0] === "insert"))).toBe(false);
  });

  it("a follow-up the user did not log is not found and nothing is saved", async () => {
    state.rpc.create_sales_activity_resolving = () => ({ data: null, error: { message: "SALES_RESOLVES_ACTIVITY_NOT_FOUND" } });
    await expect(createSalesActivityForUser({ id: ME, full_name: "רוני כהן" }, input, { resolvesActivityId: FOLLOW_UP }))
      .rejects.toThrow("SALES_RESOLVES_ACTIVITY_NOT_FOUND");
  });

  it("rejects a malformed id before touching the database", async () => {
    await expect(createSalesActivityForUser({ id: ME, full_name: "רוני כהן" }, input, { resolvesActivityId: "abc" }))
      .rejects.toThrow("SALES_RESOLVES_ACTIVITY_INVALID");
    expect(state.queries).toHaveLength(0);
  });

  it("before the migration: checks the logger, inserts, then closes the follow-up", async () => {
    state.tables.sales_activity_logs = (calls) => calls.some((c) => c[0] === "insert")
      ? { data: [savedRow()] }
      : { data: calls.some(([m]) => m === "gte") ? [] : [{ id: FOLLOW_UP, status: "follow_up" }] };
    await createSalesActivityForUser({ id: ME, full_name: "רוני כהן" }, input, { resolvesActivityId: FOLLOW_UP });
    const logQueries = state.queries.filter((q) => q.table === "sales_activity_logs");
    const check = logQueries.find((q) => q.calls.some((c) => c[0] === "select") && !q.calls.some((c) => c[0] === "insert" || c[0] === "update"))!;
    expect(check.calls).toContainEqual(["eq", "sales_user_id", ME]);
    const close = logQueries.find((q) => q.calls.some((c) => c[0] === "update"))!;
    expect(close.calls).toContainEqual(["update", { status: "done", last_edited_by_sales_user_id: ME }]);
    expect(close.calls).toContainEqual(["eq", "id", FOLLOW_UP]);
    expect(close.calls).toContainEqual(["eq", "sales_user_id", ME]);
  });

  it("before the migration: someone else's follow-up stops the save", async () => {
    state.tables.sales_activity_logs = () => ({ data: [] });
    await expect(createSalesActivityForUser({ id: ME, full_name: "רוני כהן" }, input, { resolvesActivityId: FOLLOW_UP }))
      .rejects.toThrow("SALES_RESOLVES_ACTIVITY_NOT_FOUND");
    expect(state.queries.some((q) => q.calls.some((c) => c[0] === "insert"))).toBe(false);
  });

  const form = (fields: Record<string, string>) => {
    const data = new FormData();
    for (const [key, value] of Object.entries(fields)) data.set(key, value);
    return new Request("http://localhost/api/sales/activity", { method: "POST", body: data });
  };

  it("warns before closing a follow-up and checks the specific confirmed report again", async () => {
    const fields = { customer_code: "7016", outcome: "talked", event_at: "2026-12-27T10:00:00Z", resolves_activity_id: FOLLOW_UP };
    state.tables.sales_activity_logs = () => ({ data: [savedRow({ id: OTHER, event_at: fields.event_at, raw_note: "א".repeat(300) })] });
    const response = await postActivity(form(fields));
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body).toMatchObject({ error: "SALES_SIMILAR_ACTIVITY", previous: { id: OTHER } });
    expect(body.previous.preview).toHaveLength(240);
    const q = state.queries.find((item) => item.table === "sales_activity_logs")!;
    for (const pair of [["eq","customer_code",7016], ["eq","sales_user_id",ME], ["eq","event_type","call"],
      ["neq","id",FOLLOW_UP], ["gte","event_at","2026-12-27T09:50:00.000Z"],
      ["lte","event_at","2026-12-27T10:10:00.000Z"], ["limit",1]]) expect(q.calls).toContainEqual(pair);
    expect((await postActivity(form({ ...fields, confirmed_similar_id: ME }))).status).toBe(409);
    expect(state.rpcs).toHaveLength(0);
    expect(state.queries.flatMap(q => q.calls).some(([m]) => m === "insert" || m === "update")).toBe(false);
    state.rpc.create_sales_activity_resolving = () => ({ data: savedRow() });
    expect((await postActivity(form({ ...fields, confirmed_similar_id: OTHER }))).status).toBe(201);
    expect(state.rpcs).toHaveLength(1);
  });

  it("uses the local ID and callback date, with team visibility from the session", async () => {
    state.user.scopes.push("sales_team_view");
    state.tables.sales_customer_directory = () => ({data:{customer_code:null, local_client_id:OTHER,customer_name:"בדיקה"}});
    state.tables.sales_activity_logs = () => ({data:[savedRow({event_type:"follow_up",id:OTHER,sales_user_id:OTHER})]});
    const result = await postActivity(form({local_client_id:OTHER, event_type:"follow_up", raw_note:"לחזור",next_action_date:"2026-12-30"}));
    expect(result.status).toBe(409);
    const q=state.queries.find(q=>q.table==="sales_activity_logs")!;
    expect(q.calls).toContainEqual(["eq","local_client_id",OTHER]);
    expect(q.calls).toContainEqual(["eq","next_action_date","2026-12-30"]);
    expect(q.calls.some(([,field])=>field==="sales_user_id")).toBe(false);
  });

  it("serializes simultaneous submissions for the same customer and channel", async () => {
    let writes=0;
    state.tables.sales_activity_logs = calls => {
      if (calls.some(([m])=>m==="insert")) writes++;
      return {data:writes ? [savedRow({id:OTHER,event_at:"2026-12-27T10:00:00Z"})] : []};
    };
    const send=()=>postActivity(form({customer_code:"7016",outcome:"talked"}));
    const results=await Promise.all([send(),send()]);
    expect(results.map(x=>x.status).sort()).toEqual([201,409]);
    expect(writes).toBe(1);
  });

  it("the route returns 201 with resolved.id and clears the follow-up's bell entry", async () => {
    state.rpc.create_sales_activity_resolving = () => ({ data: savedRow() });
    const response = await postActivity(form({ customer_code: "7016", outcome: "talked", resolves_activity_id: FOLLOW_UP }));
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.resolved).toEqual({ id: FOLLOW_UP });
    // "outcome" is accepted as the quick-outcome key.
    const activity = (state.rpcs[0].args as { p_activity: Record<string, unknown> }).p_activity;
    expect(activity).toMatchObject({ event_type: "call", status: "open", raw_note: "שוחחתי עם הלקוח." });
    expect((activity.metadata as Record<string, unknown>).quickOutcome).toBe("talked");
    const bell = state.queries.find((q) => q.table === "sales_notifications")!;
    expect(bell.calls).toContainEqual(["eq", "ref_id", FOLLOW_UP]);
  });

  it("the route maps a follow-up that cannot be resolved to 404 and a bad id to 400", async () => {
    state.rpc.create_sales_activity_resolving = () => ({ data: null, error: { message: "SALES_RESOLVES_ACTIVITY_NOT_FOUND" } });
    const notFound = await postActivity(form({ customer_code: "7016", quick_outcome: "talked", resolves_activity_id: FOLLOW_UP }));
    expect(notFound.status).toBe(404);
    expect(await notFound.json()).toEqual({ error: "SALES_RESOLVES_ACTIVITY_NOT_FOUND" });
    const bad = await postActivity(form({ customer_code: "7016", quick_outcome: "talked", resolves_activity_id: "nope" }));
    expect(bad.status).toBe(400);
  });

  it("without resolves_activity_id the plain insert path is unchanged", async () => {
    const response = await postActivity(form({ customer_code: "7016", quick_outcome: "talked" }));
    expect(response.status).toBe(201);
    expect(state.rpcs).toHaveLength(0);
    expect((await response.json()).resolved).toBeUndefined();
  });
});

describe("activity outcome (filter + summary.byOutcome)", () => {
  it("won/lost come from the status; other outcomes from the stored preset", () => {
    expect(salesActivityOutcome({ status: "won", quick_outcome: null })).toBe("won");
    expect(salesActivityOutcome({ status: "lost", quick_outcome: "quote_sent" })).toBe("lost");
    expect(salesActivityOutcome({ status: "follow_up", quick_outcome: "quote_sent" })).toBe("quote_sent");
    expect(salesActivityOutcome({ status: "done", quick_outcome: "no_answer" })).toBe("no_answer");
    // A "won" preset whose status was later edited back no longer counts as won.
    expect(salesActivityOutcome({ status: "open", quick_outcome: "won" })).toBeNull();
    expect(salesActivityOutcome({ status: "open", quick_outcome: null })).toBeNull();
  });

  it("summarizes type, status, outcome and logger", () => {
    const summary = summarizeSalesActivityRows([
      { sales_user_id: "a", salesperson: "רוני", event_type: "call", status: "open", quick_outcome: "talked" },
      { sales_user_id: "a", salesperson: "רוני", event_type: "email", status: "follow_up", quick_outcome: "quote_sent" },
      { sales_user_id: "b", salesperson: "שרה", event_type: "call", status: "won", quick_outcome: null },
    ], 3);
    expect(summary.total).toBe(3);
    expect(summary.complete).toBe(true);
    expect(summary.byType).toMatchObject({ call: 2, email: 1, meeting: 0 });
    expect(summary.byStatus).toMatchObject({ open: 1, follow_up: 1, won: 1, done: 0 });
    expect(summary.byOutcome).toEqual({ talked: 1, no_answer: 0, meeting_set: 0, quote_sent: 1, won: 1, lost: 0, none: 0 });
    expect(summary.byLogger).toEqual([
      expect.objectContaining({ id: "a", name: "רוני", count: 2, byType: expect.objectContaining({ call: 1, email: 1 }) }),
      expect.objectContaining({ id: "b", name: "שרה", count: 1 }),
    ]);
  });
});

describe("activity list filters and summary for the whole filtered set", () => {
  const feedRows = Array.from({ length: 2500 }, (_, index) => ({
    id: `f${index}`, sales_user_id: index % 2 ? ME : OTHER, salesperson: index % 2 ? "רוני כהן" : "שרה לוי",
    event_type: index % 5 === 0 ? "meeting" : "call", event_at: "2026-12-08T10:00:00Z", status: index % 10 === 0 ? "won" : "open",
    quick_outcome: index % 10 === 0 ? "won" : index % 3 === 0 ? "talked" : null, customer_name: "גליל", customer_code: 7016,
    local_client_id: null, client_ref: "bina:7016", raw_note: "x", account_manager_sales_user_id: ME, created_at: "x", updated_at: "x",
  }));
  beforeEach(() => {
    reset();
    state.tables.mart_sales_activity_scoped = (calls) => ({ data: rangeOf(calls, feedRows), count: feedRows.length });
    state.tables.sales_activity_logs = () => ({ data: [] });
    state.tables.mart_sales_touch_sequence = () => ({ data: [] });
  });
  const feedQueries = () => state.queries.filter((q) => q.table === "mart_sales_activity_scoped");
  // The summary reads only the counting columns; the list starts with the row id.
  const isSummary = (q: { calls: Call[] }) => String(q.calls.find((c) => c[0] === "select")?.[1]).startsWith("sales_user_id,");
  const listQuery = () => feedQueries().find((q) => !isSummary(q))!;
  const summaryQueries = () => feedQueries().filter(isSummary);

  it("counts every matching row, not just the page", async () => {
    const result = await fetchSalesActivityFeed({ id: ME, canViewTeam: true }, { scope: "team", limit: 50 });
    expect(result.rows).toHaveLength(50);
    expect(result.summary!.total).toBe(2500);
    expect(result.summary!.complete).toBe(true);
    expect(result.summary!.byType.meeting).toBe(500);
    expect(result.summary!.byOutcome.won).toBe(250);
    expect(result.summary!.byLogger.map((l) => [l.id, l.count])).toEqual([[ME, 1250], [OTHER, 1250]]); // tie: by name
    expect(summaryQueries()).toHaveLength(3); // 3 pages of 1000
  });

  it("outcome=won filters on the status; other outcomes on metadata.quickOutcome outside won/lost", async () => {
    await fetchSalesActivityFeed({ id: ME, canViewTeam: false }, { scope: "my_customers", outcome: "won", summary: false });
    expect(listQuery().calls).toContainEqual(["eq", "status", "won"]);
    state.queries = [];
    await fetchSalesActivityFeed({ id: ME, canViewTeam: false }, { scope: "my_customers", outcome: "meeting_set", summary: false });
    expect(listQuery().calls).toContainEqual(["eq", "metadata->>quickOutcome", "meeting_set"]);
    expect(listQuery().calls).toContainEqual(["not", "status", "in", "(won,lost)"]);
    await expect(fetchSalesActivityFeed({ id: ME, canViewTeam: false }, { scope: "mine", outcome: "bogus" })).rejects.toThrow("SALES_ACTIVITY_FILTER_INVALID");
  });

  it("the summary uses the same filters as the list", async () => {
    await fetchSalesActivityFeed({ id: ME, canViewTeam: false }, { scope: "my_customers", outcome: "talked", eventType: "call" });
    for (const query of summaryQueries()) {
      expect(query.calls).toContainEqual(["eq", "account_manager_sales_user_id", ME]);
      expect(query.calls).toContainEqual(["eq", "metadata->>quickOutcome", "talked"]);
      expect(query.calls).toContainEqual(["eq", "event_type", "call"]);
    }
  });

  it("due=overdue keeps open follow-ups dated before today; several loggers use in()", async () => {
    await fetchSalesActivityFeed({ id: ME, canViewTeam: true }, { scope: "team", due: "overdue", loggerId: `${ME},${OTHER}`, summary: false });
    const calls = listQuery().calls;
    expect(calls).toContainEqual(["in", "status", ["new", "open", "follow_up"]]);
    expect(calls.some((c) => c[0] === "lt" && c[1] === "next_action_date")).toBe(true);
    expect(calls).toContainEqual(["in", "sales_user_id", [ME, OTHER]]);
    await expect(fetchSalesActivityFeed({ id: ME, canViewTeam: true }, { scope: "team", due: "later" })).rejects.toThrow("SALES_ACTIVITY_FILTER_INVALID");
  });

  it("the route accepts the UI's names (my-customers, type, logger) and summary=0", async () => {
    const response = await getActivities(new Request(`http://localhost/api/sales/activities?scope=my-customers&type=email&logger=${OTHER}&outcome=quote_sent&summary=0`));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.scope).toBe("my_customers");
    expect(body.summary).toBeNull();
    const calls = listQuery().calls as Call[];
    expect(calls).toContainEqual(["eq", "event_type", "email"]);
    expect(calls).toContainEqual(["eq", "sales_user_id", OTHER]);
    expect(calls).toContainEqual(["eq", "metadata->>quickOutcome", "quote_sent"]);
  });

  it("each row carries its outcome (preset id, or won/lost from the status) and never the rest of metadata", async () => {
    const result = await fetchSalesActivityFeed({ id: ME, canViewTeam: true }, { scope: "team", limit: 10, summary: false });
    const select = String(listQuery().calls.find((c) => c[0] === "select")?.[1]);
    expect(select).toContain("quick_outcome:metadata->>quickOutcome");
    expect(select.split(",")).not.toContain("metadata");
    const byId = new Map(result.rows.map((row) => [row.id, row]));
    expect(byId.get("f0")!.outcome).toBe("won"); // status won
    expect(byId.get("f3")!.outcome).toBe("talked"); // preset
    expect(byId.get("f1")!.outcome).toBeNull(); // neither
    for (const row of result.rows) {
      expect(row).not.toHaveProperty("quick_outcome");
      expect(row).not.toHaveProperty("metadata");
    }
  });

  it("a no-answer entry has the same outcome in the filtered feed as in the profile", async () => {
    const noAnswer = { ...feedRows[1], id: "na", status: "follow_up", quick_outcome: "no_answer" };
    state.tables.mart_sales_activity_scoped = () => ({ data: [noAnswer], count: 1 });
    const result = await fetchSalesActivityFeed({ id: ME, canViewTeam: false }, { scope: "mine", eventType: "call", summary: false });
    expect(result.rows[0]).toMatchObject({ status: "follow_up", outcome: "no_answer" });
  });

  it("a rep still cannot ask for team scope", async () => {
    const response = await getActivities(new Request("http://localhost/api/sales/activities?scope=team"));
    expect(response.status).toBe(403);
  });
});
