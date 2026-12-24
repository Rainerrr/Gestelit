import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { planReport, resolvePlan } from "@/lib/automations/plan";
import {
  allowedItems,
  contentFor,
  isReportRequest,
  type ReportPlan,
} from "@/lib/automations/items";
import { previewToken, verifyPreview } from "@/lib/automations/approval";
import { POST } from "@/app/api/account/automations/chat/route";
import type { PortalUser } from "@/lib/auth/portal-session";

const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  rpc: vi.fn(),
  create: vi.fn(),
  prefs: vi.fn(),
}));
vi.mock("openai", () => ({
  default: class OpenAI {
    responses = { create: mocks.create };
  },
}));
vi.mock("@/lib/auth/portal-session", () => ({
  getPortalSessionUser: mocks.user,
  assertSameOrigin: () => {},
}));
vi.mock("@/lib/supabase/client", () => ({
  createServiceSupabase: () => ({
    rpc: mocks.rpc,
    from: () => ({
      select() {
        return this;
      },
      eq() {
        return this;
      },
      maybeSingle: mocks.prefs,
    }),
  }),
}));
const person: PortalUser = {
  id: "00000000-0000-4000-8000-000000000101",
  portal_role: "sales",
  full_name: "אור",
  email: "rep@example.org",
  is_active: true,
  phone: null,
  session_version: 1,
};
const prior: ReportPlan = {
  items: ["meetings"],
  time: "09:00",
  enabled: false,
};
const signal = new AbortController().signal;
const rpc = (fn: string) => {
  switch (fn) {
    case "get_briefing_actor":
      return { maybeSingle: () => ({ data: { ...person, role: "sales" } }) };
    case "sales_user_has_scope":
      return { data: true };
    case "get_daily_briefing":
      return {
        data: {
          day: "2026-12-24",
          metrics: [{ label: "פגישות", value: 9 }],
          tasks: [],
          actor: { ...person, role: "sales" },
        },
      };
    case "approve_briefing":
      return { data: true };
    default:
      throw Error("Unexpected RPC");
  }
};
function request(body: unknown) {
  return POST(
    new Request("https://example.org/api/account/automations/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}
beforeEach(() => {
  vi.stubEnv("PORTAL_SESSION_SECRET", "only-a-local-briefing-fixture");
  vi.stubEnv("OPENAI_API_KEY", "");
  vi.stubEnv("OPENAI_MODEL", "");
  mocks.prefs.mockResolvedValue({ data: null });
  mocks.user.mockResolvedValue(person);
  mocks.rpc.mockImplementation(rpc);
});
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});
describe("chat routing and local interpretation", () => {
  it.each([
    "תוסיף לדוח היומי שלי גם פגישות",
    "כל בוקר ב־9 רק מספר שיחות",
    "I want my daily report to include overdue callbacks",
    "Remove purchasing from my report",
    "שלח לי כל יום סיכום של אתמול",
  ])("routes %s", (q) => expect(isReportRequest(q)).toBe(true));
  it.each([
    "כמה פגישות היו אתמול?",
    "Show me a summary of sales",
    "מה ההכנסות לפי חודש?",
    "show me orders from last week",
  ])("keeps ordinary question %s", (q) =>
    expect(isReportRequest(q)).toBe(false),
  );
  it("creates a granular schedule, revises it twice and retains an untouched time", async () => {
    const plan = await planReport(
      "כל בוקר ב־8:15 רק פגישות ולקוחות לחזרה באיחור",
      prior,
      "sales",
      signal,
    );
    expect(plan).toEqual({
      items: ["meetings", "overdueCallbacks"],
      time: "08:15",
      enabled: true,
    });
    const added = await planReport("add calls", plan, "sales", signal);
    expect(added.items).toEqual([...plan.items, "calls"]);
    expect(await planReport("בלי פגישות", added, "sales", signal)).toEqual({
      ...plan,
      items: ["overdueCallbacks", "calls"],
    });
  });
  it("keeps a paused report paused when editing its contents", async () => {
    expect(
      await planReport("תוסיף לדוח רק שיחות", prior, "sales", signal),
    ).toMatchObject({ enabled: false, time: "09:00" });
  });
  it("limits an admin report across departments", async () => {
    const p = await planReport(
      "every morning at 9 overdue jobs and missing supplier invoices",
      prior,
      "admin",
      signal,
    );
    expect(p.items).toEqual(["lateJobs", "invoiceGaps"]);
    expect(contentFor(p.items)).toEqual({
      sections: ["tasks"],
      topics: ["production", "purchasing"],
    });
  });
  it("maps empty and disallowed requests to clarification or denial", async () => {
    for (const q of [
      "weekly report",
      "salary report",
      "remove meetings",
      "send my report to external@example.com",
      "only overdue jobs",
      "רק רכש",
    ])
      await expect(planReport(q, prior, "sales", signal)).rejects.toThrow();
  });
});
describe("restricted AI decision", () => {
  it("supplies only authorized item choices, without contact or operational data", async () => {
    vi.stubEnv("OPENAI_API_KEY", "mock");
    vi.stubEnv("OPENAI_MODEL", "test");
    mocks.create.mockResolvedValue({
      status: "completed",
      output_text: JSON.stringify({
        status: "ready",
        items: ["calls", "meetings"],
        time: null,
        enable: false,
      }),
    });
    const next = await planReport(
      "הייתי רוצה לראות גם כמה שיחות עשיתי",
      prior,
      "sales",
      signal,
    );
    expect(next.items).toEqual(["calls", "meetings"]);
    const req = mocks.create.mock.calls[0][0];
    expect(req.store).toBe(false);
    expect(req.text.format.schema.properties.items.items.enum).toEqual(
      allowedItems("sales"),
    );
    expect(req.input).not.toMatch(
      /invoiceCount|lateJobs|@example|portal_role|customer_name/,
    );
    expect(req.tools).toBeUndefined();
  });
  it.each([
    { items: ["invoiceGaps"] },
    { items: ["jobsCount", "calls"] },
    { items: [] },
    { items: ["calls", "calls"] },
    { time: "25:00" },
    { status: "unsupported" },
    { recipient: "other@example.org" },
    { sql: "select 1" },
  ])("rejects invalid decisions %j", (bad) => {
    expect(() =>
      resolvePlan(
        {
          status: "ready",
          items: ["calls"],
          time: null,
          enable: false,
          ...bad,
        },
        prior,
        allowedItems("sales"),
      ),
    ).toThrow();
  });
});
describe("authenticated preview and approval", () => {
  it("binds approvals to the account, session, role and deadline", () => {
    vi.useFakeTimers();
    const token = previewToken(person, prior, null);
    expect(verifyPreview(person, token).plan).toEqual(prior);
    for (const patch of [
      { id: "other" },
      { portal_role: "admin" as const },
      { email: "new@example.org" },
      { session_version: 2 },
    ])
      expect(() => verifyPreview({ ...person, ...patch }, token)).toThrow();
    expect(() => verifyPreview(person, token + "x")).toThrow();
    vi.advanceTimersByTime(900001);
    expect(() => verifyPreview(person, token)).toThrow();
  });
  it("previews, edits and writes exactly the reviewed plan only after approval", async () => {
    const draft = await (
      await request({ action: "preview", prompt: "כל בוקר ב־9 רק פגישות" })
    ).json();
    expect(draft.html).toContain("פגישות");
    expect(draft.html).toContain("data:image/png");
    const revision = await (
      await request({
        action: "preview",
        prompt: "תוסיף גם שיחות",
        previous: draft.token,
      })
    ).json();
    expect(revision.plan.items).toEqual(["meetings", "calls"]);
    expect(mocks.rpc.mock.calls.some(([fn]) => fn === "approve_briefing")).toBe(
      false,
    );
    expect(
      (
        await request({
          action: "approve",
          token: revision.token,
          items: ["invoiceCount"],
        })
      ).status,
    ).toBe(400);
    expect(
      (await request({ action: "approve", token: revision.token })).status,
    ).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith(
      "approve_briefing",
      expect.objectContaining({
        p_user: person.id,
        p_time: "09:00",
        p_items: ["meetings", "calls"],
        p_revision: null,
        p_role: "sales",
        p_topics: ["sales"],
      }),
    );
  });
  it("does not issue an approval for unavailable reports or revoked AI scope", async () => {
    mocks.rpc.mockImplementation((fn) =>
      fn === "get_daily_briefing" ? { error: true } : rpc(fn),
    );
    expect(
      (await request({ action: "preview", prompt: "only calls" })).status,
    ).toBe(503);
    mocks.rpc.mockImplementation((fn) =>
      fn === "sales_user_has_scope" ? { data: false } : rpc(fn),
    );
    expect(
      (
        await request({
          action: "approve",
          token: previewToken(person, prior, null),
        })
      ).status,
    ).toBe(403);
    expect(mocks.rpc.mock.calls.some(([fn]) => fn === "approve_briefing")).toBe(
      false,
    );
  });
  it("rejects stale revisions and anonymous requests", async () => {
    const token = previewToken(person, prior, null);
    mocks.prefs.mockResolvedValue({ data: { changed_at: "updated" } });
    expect(
      (
        await request({
          action: "preview",
          previous: token,
          prompt: "add calls",
        })
      ).status,
    ).toBe(409);
    mocks.rpc.mockImplementation((fn) =>
      fn === "approve_briefing" ? { data: false } : rpc(fn),
    );
    expect((await request({ action: "approve", token })).status).toBe(409);
    mocks.user.mockResolvedValue(null);
    expect((await request({ action: "approve", token })).status).toBe(403);
  });
});
