import { describe, expect, it } from "vitest";
import {
  BLOCKING_FAILURE_THRESHOLD,
  classifySessionResponse,
  INITIAL_PORTAL_STATE,
  nextPortalState,
  portalConnection,
  portalLoading,
  refreshRetryDelayMs,
  type PortalRefreshOutcome,
} from "@/lib/auth/portal-refresh";
import {
  parseJsonSafely,
  parseRetryAfterSeconds,
  readJsonResponse,
} from "@/lib/utils/safe-json";
import {
  resolvePostLoginPath,
  sanitizeNextPath,
  signInPathFor,
} from "@/lib/auth/next-path";
import {
  describeLoginFailure,
  retryMinutesLabel,
} from "@/lib/auth/login-errors";
import type { PortalUser } from "@/lib/auth/portal-session";

const user: PortalUser = {
  id: "u1",
  email: "a@example.test",
  full_name: "א",
  phone: null,
  is_active: true,
  portal_role: "purchasing",
  session_version: 1,
};
const fail: PortalRefreshOutcome = { kind: "failure" };
const run = (...outcomes: PortalRefreshOutcome[]) =>
  outcomes.reduce(nextPortalState, INITIAL_PORTAL_STATE);

describe("portal refresh failure counter", () => {
  it("keeps the last known user after a failed poll and shows a banner, not a lockout", () => {
    const state = run({ kind: "user", user }, fail);
    expect(state.user).toEqual(user);
    expect(state.consecutiveFailures).toBe(1);
    expect(portalConnection(state)).toBe("reconnecting");
    expect(portalLoading(state)).toBe(false);
  });

  it("never blocks a known user however many refreshes fail", () => {
    const state = run({ kind: "user", user }, fail, fail, fail, fail, fail);
    expect(state.user).toEqual(user);
    expect(portalConnection(state)).toBe("reconnecting");
  });

  it("recovers and resets the counter on the next good answer", () => {
    const state = run({ kind: "user", user }, fail, fail, { kind: "user", user });
    expect(state.consecutiveFailures).toBe(0);
    expect(portalConnection(state)).toBe("ok");
  });

  it("only blocks with no known user after at least two failures", () => {
    expect(BLOCKING_FAILURE_THRESHOLD).toBe(2);
    const once = run(fail);
    expect(portalConnection(once)).toBe("reconnecting");
    expect(portalLoading(once)).toBe(true);
    const twice = run(fail, fail);
    expect(portalConnection(twice)).toBe("blocked");
    expect(portalLoading(twice)).toBe(false);
  });

  it("treats only 200 {user:null} as signed out", () => {
    const state = run({ kind: "user", user }, { kind: "signed-out" });
    expect(state.user).toBeNull();
    expect(state.resolved).toBe(true);
    expect(portalConnection(state)).toBe("ok");
  });

  it("classifies session responses", () => {
    expect(classifySessionResponse({ status: 200, data: { user } })).toEqual({ kind: "user", user });
    expect(classifySessionResponse({ status: 200, data: { user: null } })).toEqual({ kind: "signed-out" });
    expect(classifySessionResponse({ status: 503, data: { error: "AUTHORIZATION_UNAVAILABLE" } }).kind).toBe("failure");
    expect(classifySessionResponse({ status: 401, data: { user: null } }).kind).toBe("failure");
    expect(classifySessionResponse({ status: 200, data: null }).kind).toBe("failure");
    expect(classifySessionResponse({ status: 200, data: {} }).kind).toBe("failure");
    expect(classifySessionResponse({ status: 200, data: { user: "x" } }).kind).toBe("failure");
  });

  it("backs off 2, 4, 8, 16 then 30 seconds, with bounded jitter", () => {
    expect([0, 1, 2, 3, 4, 5, 9].map((n) => refreshRetryDelayMs(n))).toEqual([
      0, 2000, 4000, 8000, 16000, 30000, 30000,
    ]);
    expect(refreshRetryDelayMs(1, 0.5)).toBe(2200);
    expect(refreshRetryDelayMs(5, 5)).toBeLessThanOrEqual(36000);
  });
});

describe("safe JSON parsing", () => {
  it("parses JSON and returns null for HTML, empty or broken bodies", () => {
    expect(parseJsonSafely('{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonSafely("<!DOCTYPE html><html>blocked</html>")).toBeNull();
    expect(parseJsonSafely("")).toBeNull();
    expect(parseJsonSafely('{"a":')).toBeNull();
    expect(parseJsonSafely(undefined)).toBeNull();
  });

  it("reads a proxy HTML page as non-JSON without throwing", async () => {
    const result = await readJsonResponse(
      new Response("<html>Access denied by policy</html>", { status: 502 }),
    );
    expect(result).toMatchObject({ status: 502, ok: false, data: null, nonJson: true });
  });

  it("reads JSON and the Retry-After header", async () => {
    const result = await readJsonResponse(
      Response.json({ error: "SALES_LOGIN_RATE_LIMITED" }, { status: 429, headers: { "Retry-After": "600" } }),
    );
    expect(result.data).toEqual({ error: "SALES_LOGIN_RATE_LIMITED" });
    expect(result.retryAfterSeconds).toBe(600);
    expect(parseRetryAfterSeconds("abc")).toBeNull();
    expect(parseRetryAfterSeconds(null)).toBeNull();
  });
});

describe("next-path validation", () => {
  it("accepts same-site relative paths only", () => {
    expect(sanitizeNextPath("/purchasing")).toBe("/purchasing");
    expect(sanitizeNextPath("/sales/customers?id=1#x")).toBe("/sales/customers?id=1");
    for (const bad of [
      "//evil.example",
      "/\\evil.example",
      "https://evil.example",
      "javascript:alert(1)",
      "purchasing",
      "",
      "/a\nb",
      "/sign-in",
      `/${"a".repeat(600)}`,
      null,
      undefined,
    ])
      expect(sanitizeNextPath(bad as string)).toBeNull();
  });

  it("honours next only when the role may open it", () => {
    expect(resolvePostLoginPath("/purchasing", "purchasing")).toBe("/purchasing");
    expect(resolvePostLoginPath("/admin/users", "purchasing")).toBe("/purchasing");
    expect(resolvePostLoginPath("/admin/users", "admin")).toBe("/admin/users");
    expect(resolvePostLoginPath("/sales/dashboard", "sales")).toBe("/sales/dashboard");
    expect(resolvePostLoginPath("//evil.example/admin", "admin")).toBe("/admin");
    expect(resolvePostLoginPath(null, "sales", "/sales/dashboard")).toBe("/sales/dashboard");
  });

  it("builds the sign-in link with the current page", () => {
    expect(signInPathFor("/purchasing")).toBe("/sign-in?next=%2Fpurchasing");
    expect(signInPathFor("/admin/jobs", "?tab=2")).toBe("/sign-in?next=%2Fadmin%2Fjobs%3Ftab%3D2");
    expect(signInPathFor("/")).toBe("/sign-in");
    expect(signInPathFor("/sign-in")).toBe("/sign-in");
  });
});

describe("login failure messages", () => {
  const base = { ok: false, nonJson: false, retryAfterSeconds: null };
  it("explains a non-JSON response as a network or proxy block", () => {
    const text = describeLoginFailure({ ...base, status: 502, data: null, nonJson: true });
    expect(text).toContain("502");
    expect(text).toContain("רשת המשרד");
  });
  it("gives a specific reason per status", () => {
    expect(describeLoginFailure({ ...base, status: 403, data: { error: "FORBIDDEN" } })).toContain("מכתובת אחרת");
    expect(describeLoginFailure({ ...base, status: 429, data: { error: "SALES_LOGIN_RATE_LIMITED" }, retryAfterSeconds: 600 })).toContain("בעוד 10 דקות");
    expect(describeLoginFailure({ ...base, status: 503, data: { error: "AUTHORIZATION_UNAVAILABLE" } })).toContain("לא זמינה");
    expect(describeLoginFailure({ ...base, status: 400, data: { error: "EMAIL_PASSWORD_REQUIRED" } })).toContain("גרסה ישנה");
    expect(describeLoginFailure({ ...base, status: 401, data: { error: "INVALID_EMAIL_OR_PASSWORD" } })).toBe("האימייל או הסיסמה לא נכונים");
  });
  it("rounds Retry-After up to whole minutes", () => {
    expect(retryMinutesLabel(30)).toBe("בעוד דקה");
    expect(retryMinutesLabel(61)).toBe("בעוד 2 דקות");
    expect(retryMinutesLabel(null)).toBe("בעוד 15 דקות");
  });
});
