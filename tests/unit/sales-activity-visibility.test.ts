import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = [string, ...unknown[]];
const state = vi.hoisted(() => ({
  queries: [] as Array<{ table: string; calls: Call[] }>,
  tables: {} as Record<string, (calls: Call[]) => { data: unknown; count?: number }>,
}));
// The single-client read functions answer like their views filtered by the key (lib/data/sales-log.ts, perf Dec 2026).
const viewRpc: Record<string, [string, (args: Record<string, unknown>) => Call]> = {
  get_sales_client_profile: ["mart_sales_client_profile", (args) => ["eq", "client_ref", args.p_client_ref]],
  get_sales_client_activities: ["mart_sales_activity_scoped", (args) => ["eq", "client_ref", args.p_client_ref]],
  get_sales_touch_labels: ["mart_sales_touch_sequence", (args) => ["in", "activity_id", args.p_ids]],
};
vi.mock("@/lib/supabase/client", () => ({ createServiceSupabase: () => {
  const from = (table: string, initial: Call[] = []) => {
  const entry = { table, calls: [...initial] };
  state.queries.push(entry);
  const result = () => {
    const handler = state.tables[table];
    const value = handler ? handler(entry.calls) : { data: [] };
    return { data: value.data, count: value.count ?? (Array.isArray(value.data) ? value.data.length : null), error: null };
  };
  const query: Record<string, unknown> = {
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(resolve(result())),
    maybeSingle: async () => result(),
  };
  for (const method of ["select", "eq", "neq", "or", "in", "order", "range", "limit", "gte", "lte", "not", "ilike"]) {
    query[method] = (...args: unknown[]) => { entry.calls.push([method, ...args]); return query; };
  }
  return query;
  };
  return {
    from: (table: string) => from(table),
    rpc: (fn: string, args: Record<string, unknown>) => from(viewRpc[fn][0], [viewRpc[fn][1](args)]),
  };
} }));

import { fetchSalesClientProfile } from "@/lib/data/sales-log";
import { fetchSalesActivityFeed } from "@/lib/data/sales-activity-feed";

const client = {
  client_ref: "bina:50200", local_client_id: null, customer_code: 50200, customer_code_text: "50200", customer_name: "אריאל שלמוביץ'",
  customer_group: "פרטי", status: "פעיל", area: "מרכז", bookkeeping_no: "777", tax_id: "123456789", contact_person: "אריאל",
  phone: "03-1234567", mobile: "050-1234567", email: "a@example.com", salesperson: "מתי ברגר", opened_at: null,
  source: "bina_index", sync_status: "synced", source_filename: "x", source_updated_at: null, imported_at: "2026-01-01",
};
const activity = (id: string, salesUserId: string, salesperson: string) => ({
  id, sales_user_id: salesUserId, salesperson, event_type: "call", event_at: "2026-12-08T10:00:00Z", customer_name: client.customer_name,
  customer_code: 50200, local_client_id: null, contact_person: null, contact_occurred: true, contact_reason: null,
  raw_note: "הערה מלאה", ai_summary: null, ai_next_action: "לחזור", next_action_date: "2026-12-12",
  estimated_revenue: 5000, actual_revenue: null, currency: "ILS", status: "follow_up", source: "manual",
  portal_submitted_at: null, linked_bina_invoice_no: 9, linked_bina_order_no: null, linked_bina_delivery_no: null,
  ai_confidence: null, metadata: {}, created_at: "2026-12-08T10:00:00Z", updated_at: "2026-12-08T10:00:00Z",
});

function setupProfileTables() {
  state.tables = {
    mart_sales_client_directory: () => ({ data: client }),
    mart_sales_client_profile: () => ({ data: { account_manager: "מתי ברגר", account_manager_sales_user_id: "owner", ownership_source: "bina_index", ownership_confidence: "exact" } }),
    sales_activity_logs: (calls) => calls.some((c) => c[0] === "range")
      ? { data: [activity("a1", "owner", "מתי ברגר"), activity("a2", "rep-b", "רגב הילת")], count: 2 }
      : { data: [{ event_at: "2026-12-08T10:00:00Z" }] },
    mart_bina_sales_status: () => ({ data: [{ bina_id: "i1", invoice_no: 1, total_amount: 100 }] }),
    mart_bina_delivery_status: () => ({ data: [{ bina_id: "d1" }] }),
    bina_projection_customer_invoice_headers: () => ({ data: [{ invoice_at: "2026-01-01" }] }),
    bina_projection_deliveries: () => ({ data: [{ delivery_at: "2026-01-01" }] }),
    sales_activity_attachments: () => ({ data: [] }),
    mart_sales_touch_sequence: () => ({ data: [{ activity_id: "a1", touch_no: 3, touch_label: "שיחה 3" }, { activity_id: "a2", touch_no: 4, touch_label: "שיחה 4" }] }),
  };
}

describe("customer profile visibility (A1)", () => {
  beforeEach(() => { state.queries = []; setupProfileTables(); });

  it("a rep who does not own the customer gets a limited profile: name, owner, every entry with its logger, no money", async () => {
    const profile = await fetchSalesClientProfile({ clientRef: "bina:50200", salesUserId: "rep-b", canViewTeam: false });
    expect(profile.access).toBe("limited");
    expect(profile.ownership.accountManager).toBe("מתי ברגר");
    expect(profile.invoices).toEqual([]);
    expect(profile.deliveries).toEqual([]);
    expect(state.queries.map((q) => q.table)).not.toContain("mart_bina_sales_status");
    expect(state.queries.map((q) => q.table)).not.toContain("mart_bina_delivery_status");
    for (const field of ["phone", "mobile", "email", "tax_id", "bookkeeping_no", "contact_person"] as const) expect(profile.client[field]).toBeNull();
    expect(profile.client.customer_name).toBe("אריאל שלמוביץ'");
    const [ownerEntry, ownEntry] = profile.activities.rows;
    expect(ownerEntry).toMatchObject({ logger_name: "מתי ברגר", owner_name: "מתי ברגר", touch_label: "שיחה 3", logged_by_viewer: false, estimated_revenue: null, linked_bina_invoice_no: null, raw_note: "הערה מלאה" });
    // The rep's own entry keeps the amount the rep typed.
    expect(ownEntry).toMatchObject({ logger_name: "רגב הילת", logged_by_viewer: true, estimated_revenue: 5000 });
  });

  it("the owner sees every entry on the customer whoever logged it, with full data", async () => {
    const profile = await fetchSalesClientProfile({ clientRef: "bina:50200", salesUserId: "owner", canViewTeam: false });
    expect(profile.access).toBe("full");
    expect(profile.coverage.visibleScope).toBe("customer");
    expect(profile.invoices).toHaveLength(1);
    expect(profile.client.phone).toBe("03-1234567");
    const activityQuery = state.queries.find((q) => q.table === "sales_activity_logs" && q.calls.some((c) => c[0] === "range"))!;
    expect(activityQuery.calls.some((c) => c[0] === "eq" && c[1] === "sales_user_id")).toBe(false);
    expect(profile.activities.rows.map((row) => [row.logger_name, row.estimated_revenue])).toEqual([["מתי ברגר", 5000], ["רגב הילת", 5000]]);
  });

  it("a manager gets the full profile of any customer", async () => {
    const profile = await fetchSalesClientProfile({ clientRef: "bina:50200", salesUserId: "manager", canViewTeam: true });
    expect(profile.access).toBe("full");
    expect(profile.coverage.visibleScope).toBe("team");
  });
});

const feedRow = (id: string, logger: string, owner: string) => ({
  ...activity(id, logger, logger === "me" ? "אני" : "אחר"),
  client_ref: "bina:50200", customer_group: "פרטי", account_manager: owner === "me" ? "אני" : "מתי ברגר", account_manager_sales_user_id: owner,
});

describe("activity report list (A4)", () => {
  beforeEach(() => {
    state.queries = [];
    state.tables = {
      mart_sales_activity_scoped: () => ({ data: [feedRow("f1", "me", "owner-x"), feedRow("f2", "rep-b", "me")], count: 2 }),
      sales_activity_attachments: () => ({ data: [] }),
      mart_sales_touch_sequence: () => ({ data: [{ activity_id: "f1", touch_no: 1, touch_label: "שיחה 1" }] }),
      sales_activity_logs: () => ({ data: [{ id: "f2", contact_reason: "הצעת מחיר" }] }),
    };
  });
  const feedQuery = () => state.queries.find((q) => q.table === "mart_sales_activity_scoped")!;
  const viewer = { id: "me", canViewTeam: false };

  it("mine = entries I logged on any customer", async () => {
    await fetchSalesActivityFeed(viewer, { scope: "mine", loggerId: "11111111-1111-1111-1111-111111111111" });
    expect(feedQuery().calls).toContainEqual(["eq", "sales_user_id", "me"]);
    // A logger filter cannot widen "mine".
    expect(feedQuery().calls.filter((c) => c[0] === "eq" && c[1] === "sales_user_id")).toHaveLength(1);
  });

  it("my_customers = every entry on customers I manage, optionally by logger", async () => {
    await fetchSalesActivityFeed(viewer, { scope: "my_customers", loggerId: "11111111-1111-1111-1111-111111111111" });
    expect(feedQuery().calls).toContainEqual(["eq", "account_manager_sales_user_id", "me"]);
    expect(feedQuery().calls).toContainEqual(["eq", "sales_user_id", "11111111-1111-1111-1111-111111111111"]);
  });

  it("team is for managers only", async () => {
    await expect(fetchSalesActivityFeed(viewer, { scope: "team" })).rejects.toThrow("SALES_FORBIDDEN");
    await fetchSalesActivityFeed({ id: "me", canViewTeam: true }, { scope: "team" });
    expect(feedQuery().calls.some((c) => c[0] === "eq" && (c[1] === "sales_user_id" || c[1] === "account_manager_sales_user_id"))).toBe(false);
  });

  it("applies the exact customer, period, status, type and sort", async () => {
    await fetchSalesActivityFeed(viewer, {
      scope: "mine", clientRef: "bina:50200", status: "follow_up", eventType: "email", sort: "callback",
      period: { preset: "today", fromDate: "2026-12-09", toDate: "2026-12-09", from: "2026-12-08T22:00:00.000Z", to: "2026-12-09T21:59:59.999Z" },
      limit: 500, offset: 20,
    });
    const calls = feedQuery().calls;
    expect(calls).toContainEqual(["eq", "client_ref", "bina:50200"]);
    expect(calls).toContainEqual(["gte", "event_at", "2026-12-08T22:00:00.000Z"]);
    expect(calls).toContainEqual(["lte", "event_at", "2026-12-09T21:59:59.999Z"]);
    expect(calls).toContainEqual(["eq", "status", "follow_up"]);
    expect(calls).toContainEqual(["eq", "event_type", "email"]);
    expect(calls).toContainEqual(["order", "next_action_date", { ascending: true, nullsFirst: false }]);
    expect(calls).toContainEqual(["range", 20, 219]);
  });

  it("rejects malformed id filters", async () => {
    await expect(fetchSalesActivityFeed(viewer, { scope: "my_customers", loggerId: "x" })).rejects.toThrow("SALES_ACTIVITY_FILTER_INVALID");
    await expect(fetchSalesActivityFeed(viewer, { scope: "mine", clientRef: "drop table" })).rejects.toThrow("SALES_ACTIVITY_FILTER_INVALID");
  });

  it("each row carries full notes, next step, callback, touch label, logger and owner", async () => {
    const result = await fetchSalesActivityFeed(viewer, { scope: "mine" });
    expect(result).toMatchObject({ count: 2, limit: 50, offset: 0, scope: "mine", sort: "newest", period: null });
    expect(result.rows[0]).toMatchObject({
      id: "f1", raw_note: "הערה מלאה", ai_next_action: "לחזור", next_action_date: "2026-12-12", touch_label: "שיחה 1", touch_no: 1,
      logger_name: "אני", owner_name: "מתי ברגר", owner_sales_user_id: "owner-x", logged_by_viewer: true, can_edit: true, is_own_customer: false,
    });
    expect(result.rows[1]).toMatchObject({ id: "f2", contact_reason: "הצעת מחיר", touch_label: null, can_edit: false, is_own_customer: true });
  });
});
