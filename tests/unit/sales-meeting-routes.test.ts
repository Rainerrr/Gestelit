import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  scope: vi.fn(), upload: vi.fn(), create: vi.fn(), feed: vi.fn(), dashboard: vi.fn(), followUps: vi.fn(), userActivities: vi.fn(),
  teamActivities: vi.fn(), portfolio: vi.fn(), pending: vi.fn(),
}));
vi.mock("@/lib/utils/storage", async (original) => ({
  ...(await original<typeof import("@/lib/utils/storage")>()), uploadSalesAttachmentToStorage: mocks.upload,
}));
vi.mock("@/lib/auth/sales-session", () => ({ requireSalesScope: mocks.scope }));
vi.mock("@/lib/data/sales-log", () => ({
  createSalesActivityForUser: mocks.create, createSalesActivityAttachment: vi.fn(), fetchSalesUserActivities: mocks.userActivities,
  fetchSalesUserSummary: vi.fn(), fetchSalesUserDashboard: mocks.dashboard, fetchSalesActivities: mocks.teamActivities,
  fetchSalesPortfolioClients: mocks.portfolio, fetchBinaClientIndex: vi.fn(),
}));
vi.mock("@/lib/data/sales-activity-feed", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/data/sales-activity-feed")>()), fetchSalesActivityFeed: mocks.feed,
}));
vi.mock("@/lib/data/sales-followups", () => ({ fetchOpenSalesFollowUps: mocks.followUps }));
vi.mock("@/lib/data/sales-notifications", () => ({ runSalesFollowUpReminders: vi.fn().mockResolvedValue(null) }));
vi.mock("@/lib/data/bina-client-onboarding", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/data/bina-client-onboarding")>()), createPendingBinaClient: mocks.pending,
}));

import { POST as createActivity } from "@/app/api/sales/activity/route";
import { GET as listActivities } from "@/app/api/sales/activities/route";
import { GET as dashboard } from "@/app/api/sales/dashboard/route";
import { POST as createClient } from "@/app/api/sales/client-index/route";
import { POST as transcribe } from "@/app/api/sales/transcribe/route";
import { BinaClientValidationError } from "@/lib/data/bina-client-onboarding";

const rep = { id: "rep-id", full_name: "רגב הילת", scopes: ["sales_personal_view", "sales_activity_write"] };
const manager = { ...rep, id: "mgr-id", scopes: [...rep.scopes, "sales_team_view"] };

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return new Request("http://localhost/api/sales/activity", { method: "POST", body: data });
}

describe("POST /api/sales/activity quick report (B1)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.scope.mockResolvedValue(rep);
    mocks.create.mockImplementation(async (_user, input) => ({ id: "new", next_action_date: null, ...input }));
  });

  it("returns the saved report and a file warning after a storage failure", async () => {
    mocks.upload.mockRejectedValue(new Error("private details"));
    const body = new FormData();
    body.set("customer_code", "1");
    body.set("quick_outcome", "talked");
    body.set("raw_note", "בדיקה");
    body.append("attachments", new Blob(["proof"], { type: "image/png" }), "proof.png");
    const response = await createActivity(new Request("http://localhost/api/sales/activity", { method: "POST", body }));
    expect(response.status).toBe(201);
    const result = await response.json();
    expect(result).toMatchObject({ activity: { id: "new", attachments: [] }, failedAttachments: ["proof.png"] });
    expect(JSON.stringify(result)).not.toContain("private details");
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });

  it("a preset fills type, status, contact and the note", async () => {
    const response = await createActivity(form({ quick_outcome: "no_answer", customer_code: "50200", customer_name: "x" }));
    expect(response.status).toBe(201);
    const input = mocks.create.mock.calls[0][1];
    expect(input).toMatchObject({ event_type: "call", status: "follow_up", contact_occurred: false, raw_note: "התקשרתי ללקוח ולא היה מענה. צריך לחזור אליו.", customer_code: 50200 });
    expect(input.metadata.quickOutcome).toBe("no_answer");
  });

  it("passes contact_reason and keeps explicit fields", async () => {
    await createActivity(form({ quick_outcome: "talked", event_type: "meeting", raw_note: "פגישה בגסטליט", contact_reason: "הצעת מחיר", customer_code: "1" }));
    expect(mocks.create.mock.calls[0][1]).toMatchObject({ event_type: "meeting", raw_note: "פגישה בגסטליט", contact_reason: "הצעת מחיר", status: "open" });
  });

  it("rejects an unknown preset with 400 and a missing customer with 404", async () => {
    const bad = await createActivity(form({ quick_outcome: "maybe", customer_code: "1" }));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: "SALES_QUICK_OUTCOME_INVALID" });
    mocks.create.mockRejectedValue(new Error("SALES_CLIENT_NOT_FOUND"));
    expect((await createActivity(form({ event_type: "call", raw_note: "x", customer_code: "1" }))).status).toBe(404);
  });

  it("does not leak database errors", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      mocks.create.mockRejectedValue(new Error("relation does not exist"));
      const response = await createActivity(form({ event_type: "call", raw_note: "x", customer_code: "1" }));
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: "SALES_ACTIVITY_CREATE_FAILED" });
    } finally { log.mockRestore(); }
  });
});

describe("GET /api/sales/activities (A4)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.scope.mockResolvedValue(rep);
    mocks.feed.mockResolvedValue({ rows: [], count: 0 });
  });

  it("defaults to my entries, newest first", async () => {
    expect((await listActivities(new Request("http://localhost/api/sales/activities"))).status).toBe(200);
    expect(mocks.feed).toHaveBeenCalledWith({ id: "rep-id", canViewTeam: false }, expect.objectContaining({ scope: "mine", sort: "newest", period: null }));
  });

  it("resolves a period chip and passes every filter", async () => {
    await listActivities(new Request("http://localhost/api/sales/activities?scope=my_customers&period=yesterday&clientRef=bina:5&status=won&eventType=email&loggerId=11111111-1111-1111-1111-111111111111&sort=oldest&limit=25&offset=50"));
    const params = mocks.feed.mock.calls[0][1];
    expect(params).toMatchObject({ scope: "my_customers", sort: "oldest", clientRef: "bina:5", status: "won", eventType: "email", limit: 25, offset: 50, dateFrom: null });
    expect(params.period.preset).toBe("yesterday");
  });

  it("returns 400 for a bad scope, sort or period and 403 for team without permission", async () => {
    expect((await listActivities(new Request("http://localhost/api/sales/activities?scope=all"))).status).toBe(400);
    expect((await listActivities(new Request("http://localhost/api/sales/activities?sort=random"))).status).toBe(400);
    expect((await listActivities(new Request("http://localhost/api/sales/activities?period=decade"))).status).toBe(400);
    mocks.feed.mockRejectedValue(new Error("SALES_FORBIDDEN"));
    expect((await listActivities(new Request("http://localhost/api/sales/activities?scope=team"))).status).toBe(403);
  });
});

describe("GET /api/sales/dashboard manager scope (A3 side bug)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.dashboard.mockResolvedValue({});
    mocks.followUps.mockResolvedValue({ rows: [], total: 0, overdue: 0, dueToday: 0, today: "2026-12-09" });
    mocks.userActivities.mockResolvedValue({ rows: [] });
    mocks.teamActivities.mockResolvedValue({ rows: [] });
    mocks.portfolio.mockResolvedValue({ rows: [], count: 0, coverage: "gestelit_only" });
  });

  it("returns only personal follow-ups without loading the dashboard, even for a rep requesting team scope", async () => {
    for (const [user, scope] of [[rep, "team"], [manager, "personal"]] as const) {
      mocks.scope.mockResolvedValue(user);
      const response = await dashboard(new Request(`http://localhost/api/sales/dashboard?view=followups&scope=${scope}`));
      expect(await response.json()).toEqual({
        scope: "personal", followUps: [], followUpCounts: { total: 0, overdue: 0, dueToday: 0, today: "2026-12-09" },
      });
      expect(mocks.followUps).toHaveBeenLastCalledWith({ salesUserId: user.id, limit: 30 });
    }
    expect(mocks.dashboard).not.toHaveBeenCalled();
    expect(mocks.portfolio).not.toHaveBeenCalled();
    expect(mocks.userActivities).not.toHaveBeenCalled();
    expect(mocks.teamActivities).not.toHaveBeenCalled();
  });

  it("a manager's הכל reaches the data layer as the whole team", async () => {
    mocks.scope.mockResolvedValue(manager);
    const body = await (await dashboard(new Request("http://localhost/api/sales/dashboard?scope=team"))).json();
    expect(body.scope).toBe("team");
    expect(mocks.dashboard).toHaveBeenCalledWith(null, expect.any(Object));
    expect(mocks.followUps).toHaveBeenCalledWith(expect.objectContaining({ salesUserId: null }));
    expect(mocks.teamActivities).toHaveBeenCalled();
  });

  it("a manager's שלי and any rep stay personal", async () => {
    mocks.scope.mockResolvedValue(manager);
    await dashboard(new Request("http://localhost/api/sales/dashboard?scope=personal"));
    expect(mocks.dashboard).toHaveBeenLastCalledWith("mgr-id", expect.any(Object));
    mocks.scope.mockResolvedValue(rep);
    const body = await (await dashboard(new Request("http://localhost/api/sales/dashboard?scope=team"))).json();
    expect(body.scope).toBe("personal");
    expect(mocks.dashboard).toHaveBeenLastCalledWith("rep-id", expect.any(Object));
  });
});

describe("POST /api/sales/client-index duplicates (A2)", () => {
  const existing = { client_ref: "bina:1", customer_code: 1, local_client_id: null, customer_name: "אריאל שלמוביץ'", customer_group: null, account_manager: "מתי ברגר", account_manager_sales_user_id: "rep-b", is_own: false, source: "bina_index", sync_status: "synced" };
  const post = () => createClient(new Request("http://localhost/api/sales/client-index", { method: "POST", body: JSON.stringify({ customer_name: "אריאל שלמוביץ", customer_group: "פרטי" }) }));
  beforeEach(() => { vi.resetAllMocks(); mocks.scope.mockResolvedValue(rep); });

  it("409 names the existing customer's owner and client_ref", async () => {
    mocks.pending.mockRejectedValue(new BinaClientValidationError("CLIENT_ALREADY_EXISTS", { existingClient: existing }));
    const response = await post();
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "CLIENT_ALREADY_EXISTS", existingClient: existing });
  });

  it("a similar-name answer lists the matches with their owners", async () => {
    mocks.pending.mockRejectedValue(new BinaClientValidationError("CLIENT_SIMILAR_EXISTS", { existingClient: existing, similarClients: [existing] }));
    const response = await post();
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "CLIENT_SIMILAR_EXISTS", similarClients: [{ client_ref: "bina:1", account_manager: "מתי ברגר" }] });
  });
});

describe("POST /api/sales/transcribe guards", () => {
  beforeEach(() => { vi.resetAllMocks(); });
  it("requires a signed-in rep with write access", async () => {
    mocks.scope.mockRejectedValue(new Error("SALES_UNAUTHORIZED"));
    expect((await transcribe(new Request("http://localhost/api/sales/transcribe", { method: "POST", body: new FormData() }))).status).toBe(401);
    expect(mocks.scope).toHaveBeenCalledWith("sales_activity_write");
  });
  it("rejects a missing file, a wrong type and an oversized body", async () => {
    mocks.scope.mockResolvedValue(rep);
    expect((await transcribe(new Request("http://localhost/api/sales/transcribe", { method: "POST", body: new FormData() }))).status).toBe(400);
    const wrong = new FormData();
    wrong.set("audio", new File([new Uint8Array(10)], "x.png", { type: "image/png" }));
    expect((await transcribe(new Request("http://localhost/api/sales/transcribe", { method: "POST", body: wrong }))).status).toBe(415);
    const big = new Request("http://localhost/api/sales/transcribe", { method: "POST", body: "x", headers: { "content-length": String(20 * 1024 * 1024) } });
    expect((await transcribe(big)).status).toBe(413);
  });
});
