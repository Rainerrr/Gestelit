import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  scope: vi.fn(),
  calls: [] as unknown[][],
  rows: [] as Record<string, unknown>[],
  /** Per-query rows, consumed in order by each from(); falls back to `rows` when empty. */
  queue: [] as Record<string, unknown>[][],
  rpc: vi.fn(),
  business: vi.fn(),
}));
vi.mock("@/lib/auth/sales-session", () => ({ requireSalesScope: mocks.scope }));
vi.mock("@/lib/ai/query/sales-execute", () => ({ runSalesBusinessQuery: mocks.business }));
vi.mock("@/lib/supabase/client", () => ({
  createServiceSupabase: () => ({
    rpc: mocks.rpc,
    from: (table: string) => {
      mocks.calls.push(["from", table]);
      const data = mocks.queue.length ? mocks.queue.shift() : mocks.rows;
      const query: Record<string, unknown> = {
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(resolve({ data, error: null })),
      };
      for (const method of ["select", "eq", "neq", "or", "order", "limit", "range"])
        query[method] = (...args: unknown[]) => { mocks.calls.push([method, ...args]); return query; };
      return query;
    },
  }),
}));

import { GET as jobsRoute } from "@/app/api/sales/jobs/route";
import { GET as kpiRoute } from "@/app/api/sales/kpi/route";
import { GET as businessRoute } from "@/app/api/sales/business/route";
import { orderInvoicedRows } from "@/lib/data/sales-kpi";

const REP = { id: "rep-a", full_name: "נציג א", scopes: ["sales_personal_view", "sales_ai_query", "sales_export"] };
const MANAGER = { id: "mgr", full_name: "מנהלת", scopes: ["sales_personal_view", "sales_team_view", "sales_ai_query", "sales_export"] };
const eqCalls = () => mocks.calls.filter((call) => call[0] === "eq");

describe("GET /api/sales/jobs (S1/N2 scope)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.calls = [];
    mocks.rows = [];
    mocks.queue = [];
  });

  it("limits a rep to own customers even when team is requested", async () => {
    mocks.scope.mockResolvedValue(REP);
    const response = await jobsRoute(new Request("http://x/api/sales/jobs?q=הבימה&scope=team"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ scope: "personal", canViewTeam: false, search: "name" });
    expect(mocks.calls).toContainEqual(["from", "mart_sales_job_status"]);
    expect(eqCalls()).toContainEqual(["eq", "account_manager_sales_user_id", "rep-a"]);
    expect(eqCalls()).toContainEqual(["eq", "is_open", true]);
    expect(mocks.calls.find((call) => call[0] === "or")?.[1]).toContain("customer_name.ilike.%הבימה%");
    // No plain match: the Hebrew-tolerant key tier runs next ("הבימה" → key "הבמה"), excluding the plain rows.
    const ors = mocks.calls.filter((call) => call[0] === "or").map((call) => String(call[1]));
    expect(ors).toContain("customer_name_search_key.like.%הבמה%,title_search_key.like.%הבמה%");
    expect(ors).toContain("customer_name.is.null,customer_name.not.ilike.%הבימה%");
  });

  it("finds a job by pk\"a number within the rep's customers", async () => {
    mocks.scope.mockResolvedValue(REP);
    mocks.rows = [{ bina_id: "T-1", work_order_id: 91001, is_open: true, is_late: true, is_due_today: false, due_at: null, received_at: null }];
    const body = await (await jobsRoute(new Request("http://x/api/sales/jobs?q=91001"))).json();
    expect(body.rows).toHaveLength(1);
    expect(mocks.calls.find((call) => call[0] === "or")?.[1]).toBe(
      "work_order_id.eq.91001,and(work_order_id.gte.910010,work_order_id.lte.910019),"
      + "and(work_order_id.gte.9100100,work_order_id.lte.9100199),and(work_order_id.gte.91001000,work_order_id.lte.91001999),"
      + "and(work_order_id.gte.910010000,work_order_id.lte.910019999)",
    );
    expect(eqCalls()).toContainEqual(["eq", "account_manager_sales_user_id", "rep-a"]);
  });

  it("matches a partly typed pk\"a number by prefix, still within the rep's customers", async () => {
    mocks.scope.mockResolvedValue(REP);
    await jobsRoute(new Request("http://x/api/sales/jobs?q=911"));
    const or = String(mocks.calls.find((call) => call[0] === "or")?.[1]);
    expect(or.startsWith("work_order_id.eq.911,and(work_order_id.gte.9110,work_order_id.lte.9119),and(work_order_id.gte.91100,work_order_id.lte.91199),")).toBe(true);
    expect(or).toContain("and(work_order_id.gte.911000000,work_order_id.lte.911999999)");
    expect(or).not.toContain("1000000000");
    expect(eqCalls()).toContainEqual(["eq", "account_manager_sales_user_id", "rep-a"]);
    expect(eqCalls()).toContainEqual(["eq", "is_open", true]);
  });

  it("flags (without row data) a rep's exact pk\"a search that matches only another rep's customer", async () => {
    mocks.scope.mockResolvedValue(REP);
    mocks.queue = [[], [{ work_order_id: 91015 }]];
    const body = await (await jobsRoute(new Request("http://x/api/sales/jobs?q=91015&open=0"))).json();
    expect(body).toMatchObject({ rows: [], otherOwner: true });
    expect(JSON.stringify(body)).not.toContain("work_order_id");
    expect(mocks.calls).toContainEqual(["eq", "work_order_id", 91015]);
    expect(mocks.calls).toContainEqual(["neq", "account_manager_sales_user_id", "rep-a"]);
  });

  it("does not flag when the rep's own search found the job, for names, or for managers", async () => {
    mocks.scope.mockResolvedValue(REP);
    mocks.queue = [[{ bina_id: "T-1", work_order_id: 91001, is_open: true }]];
    expect((await (await jobsRoute(new Request("http://x/api/sales/jobs?q=91001"))).json()).otherOwner).toBe(false);
    expect(mocks.calls.some((call) => call[0] === "neq")).toBe(false);
    mocks.calls = [];
    expect((await (await jobsRoute(new Request("http://x/api/sales/jobs?q=הנמל"))).json()).otherOwner).toBe(false);
    expect(mocks.calls.some((call) => call[0] === "neq")).toBe(false);
    mocks.scope.mockResolvedValue(MANAGER);
    mocks.calls = [];
    expect((await (await jobsRoute(new Request("http://x/api/sales/jobs?q=91015"))).json()).otherOwner).toBe(false);
    expect(mocks.calls.some((call) => call[0] === "neq")).toBe(false);
  });

  it("a foreign customer's job is not returned (scope filter is server-side)", async () => {
    mocks.scope.mockResolvedValue(REP);
    await jobsRoute(new Request("http://x/api/sales/jobs?customerCode=9002"));
    expect(eqCalls()).toEqual(expect.arrayContaining([["eq", "account_manager_sales_user_id", "rep-a"], ["eq", "customer_code", 9002]]));
  });

  it("defaults a manager to the whole team, and can narrow to personal", async () => {
    mocks.scope.mockResolvedValue(MANAGER);
    expect(await (await jobsRoute(new Request("http://x/api/sales/jobs?open=0"))).json()).toMatchObject({ scope: "team" });
    expect(eqCalls().some((call) => call[1] === "account_manager_sales_user_id")).toBe(false);
    expect(eqCalls().some((call) => call[1] === "is_open")).toBe(false);
    mocks.calls = [];
    await jobsRoute(new Request("http://x/api/sales/jobs?scope=personal"));
    expect(eqCalls()).toContainEqual(["eq", "account_manager_sales_user_id", "mgr"]);
  });

  it("maps auth failures", async () => {
    mocks.scope.mockRejectedValue(new Error("SALES_UNAUTHORIZED"));
    expect((await jobsRoute(new Request("http://x/api/sales/jobs"))).status).toBe(401);
    mocks.scope.mockRejectedValue(new Error("SALES_FORBIDDEN"));
    expect((await jobsRoute(new Request("http://x/api/sales/jobs"))).status).toBe(403);
  });
});

describe("GET /api/sales/kpi (S5)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.rpc.mockResolvedValue({
      data: {
        month: "2026-11", basis: "invoice_date", scope: "personal", missing_amount_count: 1, coverage_from: "2024-01-02T00:00:00Z", latest_sync: null,
        rows: [{ currency: "USD", total_amount: 200, invoice_count: 1 }, { currency: "UNKNOWN", total_amount: 5, invoice_count: 1 }, { currency: "ILS", total_amount: 1500.5, invoice_count: 3 }],
      },
      error: null,
    });
  });

  it("asks the database for the rep's own invoices even when team is requested", async () => {
    mocks.scope.mockResolvedValue(REP);
    const body = await (await kpiRoute(new Request("http://x/api/sales/kpi?month=2026-11&scope=team"))).json();
    expect(mocks.rpc).toHaveBeenCalledWith("get_sales_month_invoiced", { viewer_id: "rep-a", month_start: "2026-11-01", requested_scope: "personal" });
    expect(body.rows.map((row: { currency: string }) => row.currency)).toEqual(["ILS", "USD", "UNKNOWN"]);
    expect(body).toMatchObject({ basis: "invoice_date", profitability: "unavailable", missing_amount_count: 1 });
  });

  it("rejects an invalid month", async () => {
    mocks.scope.mockResolvedValue(REP);
    expect((await kpiRoute(new Request("http://x/api/sales/kpi?month=2026-13"))).status).toBe(400);
  });

  it("keeps currencies apart, ILS first and unknown last", () => {
    expect(orderInvoicedRows([
      { currency: "UNKNOWN", total_amount: 1, invoice_count: 1 },
      { currency: "EUR", total_amount: 2, invoice_count: 1 },
      { currency: "ILS", total_amount: 3, invoice_count: 1 },
      { currency: "USD", total_amount: 4, invoice_count: 1 },
    ]).map((row) => row.currency)).toEqual(["ILS", "EUR", "USD", "UNKNOWN"]);
  });
});

describe("GET /api/sales/business (S2 manager default, pk\"a search)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.business.mockResolvedValue({ rows: [{ work_order_id: 91001, floor_state: "in_production" }], scannedRows: 1, sourceTruncated: false, outputTruncated: false, freshness: null, source: "mart_sales_job_status" });
  });

  it("a manager sees all customers by default", async () => {
    mocks.scope.mockResolvedValue(MANAGER);
    const body = await (await businessRoute(new Request("http://x/api/sales/business"))).json();
    expect(body.scope).toBe("team");
    expect(mocks.business.mock.calls[0][1]).toEqual({ id: "mgr", scope: "team" });
  });

  it("a rep cannot request team scope", async () => {
    mocks.scope.mockResolvedValue(REP);
    await businessRoute(new Request("http://x/api/sales/business?scope=team"));
    expect(mocks.business.mock.calls[0][1]).toEqual({ id: "rep-a", scope: "personal" });
  });

  it("searches by pk\"a number, filters open jobs and labels the floor state in Hebrew", async () => {
    mocks.scope.mockResolvedValue(REP);
    const body = await (await businessRoute(new Request("http://x/api/sales/business?search=91001&open=1"))).json();
    const plan = mocks.business.mock.calls[0][0];
    expect(plan.filters).toEqual(expect.arrayContaining([
      { column: "work_order_id", op: "eq", value: "91001" },
      { column: "is_open", op: "eq", value: "true" },
    ]));
    expect(plan.filters.some((filter: { column: string }) => filter.column === "customer_name")).toBe(false);
    expect(plan.columns).toContain("floor_state");
    expect(body.rows[0].floor_state).toBe("בייצור");
  });

  it("defaults to the last 90 days", async () => {
    mocks.scope.mockResolvedValue(REP);
    const body = await (await businessRoute(new Request("http://x/api/sales/business"))).json();
    const days = (Date.parse(body.coverage.to) - Date.parse(body.coverage.from)) / 86_400_000;
    expect(days).toBe(90);
  });
});
