import { afterEach, describe, expect, it, vi } from "vitest";
import { activityKey, createActivity, listActivities, toActivityView } from "@/lib/sales/data/activity";
import { listClientIndex, listDormant, toClientRow } from "@/lib/sales/data/clients";
import { getCalendarStatus } from "@/lib/sales/data/calendar";
import { getTeamSummary } from "@/lib/sales/data/team";

/** Adapters over the §9 backend fields (docs/sales-api-contract.md). fetch is stubbed; nothing touches a database. */

type Call = { url: string; init: RequestInit };
function stubFetch(responses: Array<{ status?: number; body: unknown }>) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = responses.shift() ?? { body: {} };
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200, headers: { "Content-Type": "application/json" } });
  }));
  return calls;
}
const query = (url: string) => Object.fromEntries(new URL(url, "http://x").searchParams);

afterEach(() => vi.unstubAllGlobals());

describe("activity adapter (contract §4.2, §4.4)", () => {
  it("sends outcome, due and several loggers as the API names them", () => {
    const key = activityKey({ scope: "team", outcome: "won", due: "late", status: "follow_up", logger: ["a", "b"], summary: false });
    const params = JSON.parse(key.slice("activities:".length));
    expect(params).toMatchObject({ scope: "team", outcome: "won", due: "overdue", status: "follow_up", loggerId: "a,b", summary: "0" });
  });

  it("reads the server summary with byLogger as an array and complete as exact", async () => {
    stubFetch([{ body: {
      rows: [{ id: "1", event_type: "call", status: "open" }], count: 120,
      summary: { total: 120, byType: { call: 100 }, byStatus: { open: 90 }, byOutcome: { talked: 40, none: 10 },
        byLogger: [{ id: "u1", name: "רוני", count: 70, byType: { call: 60 } }], complete: false },
    } }]);
    const list = await listActivities({ scope: "team" });
    expect(list.summary).toMatchObject({ source: "server", total: 120, exact: false, byOutcome: { talked: 40, none: 10 } });
    expect(list.summary.byLogger.u1).toEqual({ name: "רוני", count: 70, byType: { call: 60 } });
    expect(list.capabilities).toMatchObject({ outcomeFilter: true, serverSummary: true, byLogger: false });
  });

  it("treats resolved: { id } as closed by the server (no PATCH)", async () => {
    const calls = stubFetch([{ status: 201, body: { activity: { id: "new" }, resolved: { id: "f1" } } }]);
    const result = await createActivity({ clientRef: "bina:7016", type: "call", outcome: "talked", resolvesActivityId: "f1" });
    expect(result.resolved).toBe("server");
    expect(calls).toHaveLength(1);
    expect((calls[0].init.body as FormData).get("resolves_activity_id")).toBe("f1");
  });

  it("saves the report alone when the follow-up is not the viewer's", async () => {
    const calls = stubFetch([
      { status: 404, body: { error: "SALES_RESOLVES_ACTIVITY_NOT_FOUND" } },
      { status: 201, body: { activity: { id: "new" } } },
    ]);
    const result = await createActivity({ clientRef: "bina:7016", type: "call", resolvesActivityId: "f1" });
    expect(result.resolved).toBe("failed");
    expect(calls).toHaveLength(2);
    expect((calls[1].init.body as FormData).get("resolves_activity_id")).toBeNull();
  });

  it("falls back to PATCH only when an older server answers without resolved", async () => {
    const calls = stubFetch([{ status: 201, body: { activity: { id: "new" } } }, { body: { activity: { id: "f1" } } }]);
    const result = await createActivity({ clientRef: "bina:7016", type: "call", resolvesActivityId: "f1" });
    expect(result.resolved).toBe("patched");
    expect(calls[1].url).toBe("/api/sales/activity/f1");
  });
});

describe("customers adapter (contract §3.2, §5.3)", () => {
  it("maps a limited client-index row: money and jobs locked, last contact kept", () => {
    const row = toClientRow({
      client_ref: "bina:7120", customer_code: 7120, customer_name: "אלון שיווק", account_manager: "שרה לוי", is_own: false,
      access: "limited", last_contact_at: "2026-11-25T10:00:00Z", last_contact_touch_label: "פגישה 1", open_jobs: null, late_jobs: null, invoiced_12m: null,
    });
    expect(row).toMatchObject({ is_mine: false, access: "limited", owner_name: "שרה לוי", last_touch_label: "פגישה 1", invoiced_12m: null, invoiced_12m_primary: null });
  });

  it("sends view/bucket/owner/sort and reads counts", async () => {
    const calls = stubFetch([{ body: {
      rows: [{ client_ref: "bina:7016", customer_name: "גליל דפוס", is_own: true, access: "full", last_contact_at: null, open_jobs: 2, late_jobs: 1,
        invoiced_12m: [{ currency: "ILS", total_amount: 84300, invoice_count: 12 }] }],
      count: 3, view: "dormant", bucket: "attention", owner: "u2", sort: "last_contact",
      counts: { mine: 7, all: 1284, needs_contact: 3, buckets: { attention: 2, dormant: 1, unknown: 0, month: 4 } },
    } }]);
    const list = await listClientIndex({ view: "dormant", bucket: "attention", owner: "u2" });
    expect(query(calls[0].url)).toMatchObject({ view: "dormant", bucket: "attention", owner: "u2", limit: "30" });
    expect(list).toMatchObject({ view: "dormant", bucket: "attention", owner: "u2", total: 3 });
    expect(list.counts).toEqual({ mine: 7, all: 1284, needs_contact: 3, buckets: { attention: 2, dormant: 1, unknown: 0, month: 4 } });
    expect(list.rows[0].invoiced_12m_primary).toEqual({ currency: "ILS", amount: 84300, count: 12 });
    expect(list.capabilities).toEqual({ lastContact: true, openJobs: true, invoiced12m: true, ownerFilter: true });
  });

  it("reads dormant buckets and per-owner counts for managers", async () => {
    stubFetch([{ body: {
      rows: [], count: 0, owner: "all",
      buckets: { attention: 5, dormant: 2, unknown: 9, not_contacted_this_month: 11 },
      owners: [{ sales_user_id: "u2", owner_name: "רוני", customers: 20, active: 10, attention: 3, dormant: 1, unknown: 6, not_contacted_this_month: 4 }],
    } }]);
    const list = await listDormant({ owner: "all" });
    expect(list).toMatchObject({ owner: "all", ownerFilter: true, counts: { not_contacted_this_month: 11 } });
    expect(list.owners?.[0]).toMatchObject({ sales_user_id: "u2", not_contacted_this_month: 4 });
  });
});

describe("calendar and team adapters (contract §7, §5.9)", () => {
  it("reads { linked, created_at }", async () => {
    stubFetch([{ body: { linked: true, created_at: "2026-12-01T08:00:00Z" } }]);
    expect(await getCalendarStatus()).toEqual({ known: true, active: true, createdAt: "2026-12-01T08:00:00Z" });
  });

  it("maps the period chips for team/summary", async () => {
    const calls = stubFetch([{ body: { reps: [], totals: {} } }, { body: { reps: [], totals: {} } }]);
    await getTeamSummary({ period: "90d" });
    await getTeamSummary({ period: "quarter" });
    expect(query(calls[0].url)).toEqual({ period: "90" });
    expect(query(calls[1].url)).toMatchObject({ period: "custom" });
  });
});

describe("activity outcome pill: one entry, one outcome on every screen", () => {
  const base = { id: "a1", event_type: "call", status: "follow_up", customer_name: "גליל", event_at: "2026-12-08T10:00:00Z" };

  it("a feed row (no metadata) and the profile row for the same entry give the same outcome", () => {
    const feed = toActivityView({ ...base, outcome: "no_answer" });
    const profile = toActivityView({ ...base, outcome: "no_answer", metadata: { quickOutcome: "no_answer" } });
    expect(feed.outcome).toBe("no_answer");
    expect(profile.outcome).toBe("no_answer");
  });

  it("the server's outcome wins, even when null", () => {
    // A "won" preset whose status was edited back: the server says no outcome, so the status pill shows.
    expect(toActivityView({ ...base, status: "open", outcome: null, metadata: { quickOutcome: "won" } }).outcome).toBeNull();
  });

  it("raw log rows without `outcome` follow the server rule (won/lost from the status, else the preset)", () => {
    expect(toActivityView({ ...base, metadata: { quickOutcome: "no_answer" } }).outcome).toBe("no_answer");
    expect(toActivityView({ ...base, status: "won", metadata: {} }).outcome).toBe("won");
    expect(toActivityView({ ...base, status: "open", metadata: { quickOutcome: "won" } }).outcome).toBeNull();
    expect(toActivityView({ ...base, metadata: { quickOutcome: "bogus" } }).outcome).toBeNull();
  });
});
