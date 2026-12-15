import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RecordingState } from "./helpers/recording-supabase";

const state = vi.hoisted(() => ({
  queries: [], rpcs: [], tables: {}, rpc: {},
  user: { id: "11111111-1111-4111-8111-111111111111", full_name: "רוני כהן", scopes: [] as string[] },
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

import { fetchSalesClientIndexList, toSalesClientIndexRow } from "@/lib/data/sales-client-index";
import { buildSalesTeamSummary, isListedSalesRep } from "@/lib/data/sales-team-summary";
import { GET as getClientIndex } from "@/app/api/sales/client-index/route";
import { GET as getDormant } from "@/app/api/sales/dormant/route";
import { PATCH as patchQuote } from "@/app/api/sales/quotes/[id]/route";
import { GET as getCalendar } from "@/app/api/sales/calendar/route";
import { GET as getTeamSummary } from "@/app/api/sales/team/summary/route";

const ME = "11111111-1111-4111-8111-111111111111";
const SARA = "33333333-3333-4333-8333-333333333333";
const QUOTE = "44444444-4444-4444-8444-444444444444";
const REP_SCOPES = ["sales_personal_view", "sales_activity_write"];
const MANAGER_SCOPES = [...REP_SCOPES, "sales_team_view"];

const indexRow = (code: number, owner: string | null, extra: Record<string, unknown> = {}) => ({
  client_ref: `bina:${code}`, local_client_id: null, customer_code: code, customer_code_text: String(code), customer_name: `לקוח ${code}`,
  customer_group: "דפוס", status: "פעיל", area: "צפון", bookkeeping_no: "B1", tax_id: "T1", contact_person: "שרה", phone: "04-1",
  mobile: "050-1", email: "a@b.c", salesperson: "x", opened_at: null, source_filename: "f", source_updated_at: null, imported_at: "2026-01-01",
  source: "bina_index", sync_status: "synced", account_manager: owner === ME ? "רוני כהן" : "שרה לוי", account_manager_sales_user_id: owner,
  activity_count: 3, last_activity_at: "2026-12-06T10:00:00Z", last_contact_at: "2026-12-06T10:00:00Z", last_contact_activity_id: `act-${code}`,
  last_contact_type: "call", days_since_contact: 3, dormancy_bucket: "active", contacted_this_month: true, next_action_date: "2026-12-12",
  next_action: "לשלוח דוגמה", invoiced_12m: [{ currency: "ILS", total_amount: 84300, invoice_count: 12 }], invoiced_12m_rank: 84300, ...extra,
});

const ownerCounts = [
  { sales_user_id: ME, owner_name: "רוני כהן", customers: 7, active: 4, attention: 2, dormant: 1, unknown: 0, not_contacted_this_month: 4 },
  { sales_user_id: SARA, owner_name: "שרה לוי", customers: 10, active: 3, attention: 1, dormant: 2, unknown: 4, not_contacted_this_month: 7 },
];

function reset(scopes = REP_SCOPES) {
  state.queries = [];
  state.rpcs = [];
  state.user.scopes = scopes;
  state.rpc = {
    // Mirrors the SQL: managers get every owner, anyone else only themselves.
    get_sales_owner_contact_counts: () => ({ data: state.user.scopes.includes("sales_team_view") ? ownerCounts : ownerCounts.filter((r) => r.sales_user_id === ME) }),
  };
  state.tables = {
    mart_sales_client_index: () => ({ data: [indexRow(7016, ME), indexRow(7120, SARA)], count: 2 }),
    mart_sales_job_status: () => ({ data: [{ customer_code: 7016, is_late: true }, { customer_code: 7016, is_late: false }, { customer_code: 7120, is_late: false }] }),
    mart_sales_touch_sequence: () => ({ data: [{ activity_id: "act-7016", touch_no: 3, touch_label: "שיחה 3" }, { activity_id: "act-7120", touch_no: 1, touch_label: "פגישה 1" }] }),
    sales_customer_directory: () => ({ data: null, count: 1284 }),
  };
}

const indexQuery = () => state.queries.find((q) => q.table === "mart_sales_client_index")!;

describe("client-index list (spec §9: last contact, open jobs, invoices, owner=, views)", () => {
  beforeEach(() => reset());

  it("a rep's own row is full; someone else's row hides contact details, jobs and money", () => {
    const rep = { id: ME, canViewTeam: false };
    const jobs = new Map([[7016, { open: 2, late: 1 }]]);
    const own = toSalesClientIndexRow(indexRow(7016, ME), rep, { jobs });
    expect(own).toMatchObject({ access: "full", is_own: true, open_jobs: 2, late_jobs: 1, phone: "04-1", invoiced_12m: [{ currency: "ILS", total_amount: 84300, invoice_count: 12 }] });
    const other = toSalesClientIndexRow(indexRow(7120, SARA), rep, { jobs });
    expect(other).toMatchObject({ access: "limited", is_own: false, open_jobs: null, late_jobs: null, invoiced_12m: null, account_manager: "שרה לוי" });
    for (const field of ["phone", "mobile", "email", "tax_id", "bookkeeping_no", "contact_person"] as const) expect(other[field]).toBeNull();
    // Contact history stays visible on every row.
    expect(other).toMatchObject({ last_contact_at: "2026-12-06T10:00:00Z", next_action_date: "2026-12-12", dormancy_bucket: "active" });
    expect(toSalesClientIndexRow(indexRow(7120, SARA), { id: ME, canViewTeam: true }, { jobs })).toMatchObject({ access: "full", open_jobs: 0, invoiced_12m: expect.any(Array) });
  });

  it("view=all for a rep lists every customer and looks up jobs only for owned customers", async () => {
    const result = await fetchSalesClientIndexList({ id: ME, canViewTeam: false }, { view: "all" });
    expect(indexQuery().calls.some((c) => c[0] === "eq" && c[1] === "account_manager_sales_user_id")).toBe(false);
    const jobsQuery = state.queries.find((q) => q.table === "mart_sales_job_status")!;
    expect(jobsQuery.calls).toContainEqual(["in", "customer_code", [7016]]);
    expect(result.rows.map((row) => [row.customer_code, row.access, row.open_jobs, row.late_jobs, row.last_contact_touch_label]))
      .toEqual([[7016, "full", 2, 1, "שיחה 3"], [7120, "limited", null, null, "פגישה 1"]]);
    expect(result.sort).toBe("name");
  });

  it("view=mine filters to the viewer and sorts by last contact, oldest first", async () => {
    await fetchSalesClientIndexList({ id: ME, canViewTeam: false }, { view: "mine" });
    expect(indexQuery().calls).toContainEqual(["eq", "account_manager_sales_user_id", ME]);
    expect(indexQuery().calls).toContainEqual(["order", "last_contact_at", { ascending: true, nullsFirst: true }]);
  });

  it("view=dormant: a rep sees own customers in the three buckets; owner= is ignored for reps", async () => {
    await fetchSalesClientIndexList({ id: ME, canViewTeam: false }, { view: "dormant", ownerId: SARA });
    expect(indexQuery().calls).toContainEqual(["eq", "account_manager_sales_user_id", ME]);
    expect(indexQuery().calls).toContainEqual(["in", "dormancy_bucket", ["attention", "dormant", "unknown"]]);
  });

  it("view=dormant for a manager: owner= picks one rep, bucket=month means not contacted this month", async () => {
    await fetchSalesClientIndexList({ id: ME, canViewTeam: true }, { view: "dormant", ownerId: SARA, bucket: "month" });
    expect(indexQuery().calls).toContainEqual(["eq", "account_manager_sales_user_id", SARA]);
    expect(indexQuery().calls).toContainEqual(["eq", "contacted_this_month", false]);
    state.queries = [];
    await fetchSalesClientIndexList({ id: ME, canViewTeam: true }, { view: "dormant" });
    expect(indexQuery().calls).toContainEqual(["not", "account_manager_sales_user_id", "is", null]);
  });

  it("a rep cannot sort every customer by invoices; a manager can", async () => {
    await expect(fetchSalesClientIndexList({ id: ME, canViewTeam: false }, { view: "all", sort: "invoiced" })).rejects.toThrow("SALES_FORBIDDEN");
    await fetchSalesClientIndexList({ id: ME, canViewTeam: false }, { view: "mine", sort: "invoiced" });
    await fetchSalesClientIndexList({ id: ME, canViewTeam: true }, { view: "all", sort: "invoiced" });
    expect(indexQuery().calls).toContainEqual(["order", "invoiced_12m_rank", { ascending: false, nullsFirst: false }]);
  });

  it("the route returns rows, chip counts and rejects unknown views", async () => {
    const response = await getClientIndex(new Request("http://localhost/api/sales/client-index?view=all"));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({ view: "all", count: 2, counts: { mine: 7, all: 1284, needs_contact: 3, buckets: { attention: 2, dormant: 1, unknown: 0, month: 4 } } });
    expect((await getClientIndex(new Request("http://localhost/api/sales/client-index?view=everyone"))).status).toBe(400);
    expect((await getClientIndex(new Request("http://localhost/api/sales/client-index?view=all&sort=invoiced"))).status).toBe(403);
  });

  it("without view the old behaviour stays: a rep gets own customers even with mine=false", async () => {
    await getClientIndex(new Request("http://localhost/api/sales/client-index?mine=false"));
    expect(indexQuery().calls).toContainEqual(["eq", "account_manager_sales_user_id", ME]);
  });

  it("a manager's owner= scopes the list and the counts", async () => {
    reset(MANAGER_SCOPES);
    const body = await (await getClientIndex(new Request(`http://localhost/api/sales/client-index?view=all&owner=${SARA}`))).json();
    expect(indexQuery().calls).toContainEqual(["eq", "account_manager_sales_user_id", SARA]);
    expect(body.counts).toEqual({ mine: 7, all: 10, needs_contact: 7, buckets: { attention: 1, dormant: 2, unknown: 4, month: 7 } });
    expect(body.owner).toBe(SARA);
  });

  it("serves list rows and optional header counts independently", async () => {
    const base = "http://localhost/api/sales/client-index";
    const list = await (await getClientIndex(new Request(base + "?view=mine&counts=0"))).json();
    expect(list.rows).toHaveLength(2);
    expect(list.counts).toBeNull();
    expect(state.rpcs).toHaveLength(0);
    state.queries = [];
    const counts = await (await getClientIndex(new Request(base + "?counts=only"))).json();
    expect(counts.counts.mine).toBe(7);
    expect(state.queries.some(({ table }) => table === "mart_sales_client_index")).toBe(false);
  });

  it("before the migration the list falls back to the directory without the new columns", async () => {
    state.tables.mart_sales_client_index = () => ({ data: null, error: { message: "Could not find the table 'public.mart_sales_client_index' in the schema cache" } });
    state.tables.sales_customer_directory = () => ({ data: [indexRow(7016, ME)], count: 1 });
    const result = await fetchSalesClientIndexList({ id: ME, canViewTeam: false }, { view: "mine" });
    expect(result.rows[0]).toMatchObject({ customer_code: 7016, invoiced_12m: null, access: "full" });
    await expect(fetchSalesClientIndexList({ id: ME, canViewTeam: false }, { view: "dormant" })).rejects.toThrow();
  });
});

describe("dormant: owner= and counts per owner (managers)", () => {
  beforeEach(() => {
    reset();
    state.tables.mart_sales_client_dormancy = () => ({ data: [], count: 0 });
  });
  const dormancyQuery = () => state.queries.find((q) => q.table === "mart_sales_client_dormancy")!;

  it("a rep always gets own customers, own bucket counts and no per-owner list", async () => {
    const body = await (await getDormant(new Request(`http://localhost/api/sales/dormant?owner=${SARA}`))).json();
    expect(dormancyQuery().calls).toContainEqual(["eq", "account_manager_sales_user_id", ME]);
    expect(body.owners).toBeUndefined();
    expect(body.buckets).toEqual({ attention: 2, dormant: 1, unknown: 0, not_contacted_this_month: 4 });
  });

  it("a manager filters by owner and gets every owner's counts", async () => {
    reset(MANAGER_SCOPES);
    state.tables.mart_sales_client_dormancy = () => ({ data: [], count: 0 });
    const body = await (await getDormant(new Request(`http://localhost/api/sales/dormant?owner=${SARA}&bucket=dormant`))).json();
    expect(dormancyQuery().calls).toContainEqual(["eq", "account_manager_sales_user_id", SARA]);
    expect(dormancyQuery().calls).toContainEqual(["eq", "dormancy_bucket", "dormant"]);
    expect(body.owners.map((o: { owner_name: string; not_contacted_this_month: number }) => [o.owner_name, o.not_contacted_this_month]))
      .toEqual([["רוני כהן", 4], ["שרה לוי", 7]]);
    expect(body.buckets).toEqual({ attention: 1, dormant: 2, unknown: 4, not_contacted_this_month: 7 });
    state.queries = [];
    await getDormant(new Request("http://localhost/api/sales/dormant?owner=all"));
    expect(dormancyQuery().calls).toContainEqual(["not", "account_manager_sales_user_id", "is", null]);
    expect((await getDormant(new Request("http://localhost/api/sales/dormant?owner=x"))).status).toBe(400);
  });

  it("missing counts (migration not applied) leave buckets null instead of failing", async () => {
    state.rpc = {};
    const response = await getDormant(new Request("http://localhost/api/sales/dormant"));
    expect(response.status).toBe(200);
    expect((await response.json()).buckets).toBeNull();
  });
});

describe("quotes PATCH: managers may change any rep's quote", () => {
  const quoteRow = { id: QUOTE, sales_user_id: SARA, client_ref: "bina:7120", status: "won", sent_on: "2026-12-01", status_changed_at: "2026-12-09T10:00:00Z", snooze_until: null, last_reminded_on: null };
  beforeEach(() => {
    reset();
    state.tables.sales_quotes_manual = (calls) => ({ data: calls.some((c) => c[0] === "eq" && c[1] === "sales_user_id" && c[2] !== SARA) ? null : quoteRow });
    state.tables.sales_notifications = () => ({ data: [] });
  });
  const patch = () => patchQuote(
    new Request(`http://localhost/api/sales/quotes/${QUOTE}`, { method: "PATCH", body: JSON.stringify({ action: "won" }) }),
    { params: Promise.resolve({ id: QUOTE }) },
  );

  it("a rep can change only their own quote", async () => {
    const response = await patch();
    expect(response.status).toBe(404);
    expect(state.queries.find((q) => q.table === "sales_quotes_manual")!.calls).toContainEqual(["eq", "sales_user_id", ME]);
  });

  it("a manager changes another rep's quote", async () => {
    reset(MANAGER_SCOPES);
    state.tables.sales_quotes_manual = () => ({ data: quoteRow });
    state.tables.sales_notifications = () => ({ data: [] });
    const response = await patch();
    expect(response.status).toBe(200);
    expect((await response.json()).quote).toMatchObject({ id: QUOTE, status: "won", is_mine: false });
    expect(state.queries.find((q) => q.table === "sales_quotes_manual")!.calls.some((c) => c[0] === "eq" && c[1] === "sales_user_id")).toBe(false);
  });
});

describe("calendar link status", () => {
  beforeEach(() => reset());

  it("reports an active link with its creation time, and no link after revoke", async () => {
    state.tables.sales_calendar_subscriptions = () => ({ data: { created_at: "2026-12-01T08:00:00Z", revoked_at: null } });
    expect(await (await getCalendar()).json()).toEqual({ linked: true, created_at: "2026-12-01T08:00:00Z" });
    expect(state.queries[0].calls).toContainEqual(["eq", "sales_user_id", ME]);
    state.tables.sales_calendar_subscriptions = () => ({ data: { created_at: "2026-12-01T08:00:00Z", revoked_at: "2026-12-02T08:00:00Z" } });
    expect(await (await getCalendar()).json()).toEqual({ linked: false, created_at: null });
    state.tables.sales_calendar_subscriptions = () => ({ data: null });
    expect(await (await getCalendar()).json()).toEqual({ linked: false, created_at: null });
  });
});

describe("team summary per rep", () => {
  it("counts by type and outcome per logger, overdue follow-ups, quotes, contact and invoices per owner", () => {
    const { reps, totals } = buildSalesTeamSummary({
      users: [
        { id: ME, full_name: "רוני כהן", is_active: true, listed: true },
        { id: SARA, full_name: "שרה לוי", is_active: true, listed: true },
        { id: "idle", full_name: "משה", is_active: true, listed: true },
        { id: "buyer", full_name: "רכש", is_active: true, listed: false },
      ],
      activities: [
        { sales_user_id: ME, salesperson: "רוני כהן", event_type: "call", status: "open", quick_outcome: "talked" },
        { sales_user_id: ME, salesperson: "רוני כהן", event_type: "email", status: "follow_up", quick_outcome: "quote_sent" },
        { sales_user_id: SARA, salesperson: "שרה לוי", event_type: "meeting", status: "won", quick_outcome: null },
      ],
      overdue: [{ sales_user_id: SARA }, { sales_user_id: SARA }],
      quoteReps: [{ sales_user_id: ME, open: 3, stale: 1, won: 1, lost: 1, win_rate: 50 }],
      contact: ownerCounts,
      invoices: [
        { account_manager_sales_user_id: SARA, currency: "ILS", total_amount: 1000 },
        { account_manager_sales_user_id: SARA, currency: "ILS", total_amount: "500" },
        { account_manager_sales_user_id: SARA, currency: "USD", total_amount: 20 },
      ],
    });
    expect(reps.map((rep) => rep.name)).toEqual(["רוני כהן", "שרה לוי", "משה"]);
    const [roni, sara, moshe] = reps;
    expect(roni).toMatchObject({ activities: 2, by_type: expect.objectContaining({ call: 1, email: 1 }), by_outcome: expect.objectContaining({ talked: 1, quote_sent: 1 }) });
    expect(roni.quotes).toEqual({ open: 3, stale: 1, won: 1, lost: 1, win_rate: 50 });
    expect(roni.invoiced).toEqual([]);
    expect(sara).toMatchObject({ activities: 1, overdue_follow_ups: 2, by_outcome: expect.objectContaining({ won: 1 }) });
    expect(sara.invoiced).toEqual([{ currency: "ILS", total_amount: 1500, invoice_count: 2 }, { currency: "USD", total_amount: 20, invoice_count: 1 }]);
    expect(sara.contact).toMatchObject({ not_contacted_this_month: 7, unknown: 4 });
    expect(moshe).toMatchObject({ activities: 0, quotes: { open: 0, stale: 0, won: 0, lost: 0, win_rate: null } });
    expect(totals).toMatchObject({ activities: 3, overdue_follow_ups: 2, quotes: { open: 3, won: 1, lost: 1, win_rate: 50 } });
    expect(totals.contact?.not_contacted_this_month).toBe(11);
  });

  it("lists sales-portal users with a sales role, not admin or purchasing users who only have the default role", () => {
    expect(isListedSalesRep({ is_active: true, portal_role: "sales" }, true)).toBe(true);
    expect(isListedSalesRep({ is_active: true, portal_role: null }, true)).toBe(true);
    expect(isListedSalesRep({ is_active: true, portal_role: "admin" }, true)).toBe(false);
    expect(isListedSalesRep({ is_active: true, portal_role: "purchasing" }, true)).toBe(false);
    expect(isListedSalesRep({ is_active: true, portal_role: "sales" }, false)).toBe(false);
    expect(isListedSalesRep({ is_active: false, portal_role: "sales" }, true)).toBe(false);
  });

  it("is for managers only", async () => {
    reset();
    expect((await getTeamSummary(new Request("http://localhost/api/sales/team/summary"))).status).toBe(403);
  });

  it("the route reads the period and answers with reps and totals", async () => {
    reset(MANAGER_SCOPES);
    state.tables = {
      sales_users: () => ({ data: [{ id: ME, full_name: "רוני כהן", is_active: true, portal_role: "sales" }] }),
      sales_user_roles: () => ({ data: [{ sales_user_id: ME, role_key: "sales_manager", valid_from: "2026-01-01T00:00:00Z", valid_to: null }] }),
      sales_activity_logs: (calls) => ({ data: calls.some((c) => c[0] === "gte") ? [{ sales_user_id: ME, salesperson: "רוני כהן", event_type: "call", status: "open", quick_outcome: "no_answer" }] : [] }),
      sales_quotes_manual: () => ({ data: [] }),
      mart_sales_bina_invoices: () => ({ data: [] }),
    };
    const response = await getTeamSummary(new Request("http://localhost/api/sales/team/summary?period=month"));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.period.preset).toBe("month");
    expect(body.reps[0]).toMatchObject({ sales_user_id: ME, activities: 1, by_outcome: expect.objectContaining({ no_answer: 1 }) });
    expect(body.complete).toBe(true);
    const activityQuery = state.queries.find((q) => q.table === "sales_activity_logs" && q.calls.some((c) => c[0] === "gte"))!;
    expect(activityQuery.calls).toContainEqual(["gte", "event_at", body.period.from]);
    expect((await getTeamSummary(new Request("http://localhost/api/sales/team/summary?period=decade"))).status).toBe(400);
  });
});
