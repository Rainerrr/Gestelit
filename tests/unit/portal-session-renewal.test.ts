import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createSalesSessionToken,
  SALES_SESSION_MAX_AGE,
  SALES_SESSION_RENEW_BELOW_SECONDS,
  shouldRenewSalesSession,
  verifySalesSessionToken,
} from "@/lib/auth/session-token";
const mock = vi.hoisted(() => ({ cookie: vi.fn(), single: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: mock.cookie }),
}));
vi.mock("@/lib/supabase/client", () => ({
  createServiceSupabase: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: mock.single }) }),
    }),
  }),
}));
import { GET } from "@/app/api/auth/session/route";

const user = {
  id: "user-a",
  email: "a@example.test",
  full_name: "A",
  phone: null,
  is_active: true,
  portal_role: "purchasing",
  session_version: 3,
};
const now = () => Math.floor(Date.now() / 1000);
const issuedHoursAgo = (hours: number) =>
  createSalesSessionToken(user, now() - hours * 3600);
const newCookie = (response: Response) =>
  response.headers
    .getSetCookie()
    .find((c) => c.startsWith("sales_session="))
    ?.split(";")[0]
    .slice("sales_session=".length);

beforeEach(() => {
  vi.clearAllMocks();
  process.env.ADMIN_SESSION_SECRET = "test-secret";
  mock.single.mockResolvedValue({ data: user, error: null });
});
afterEach(() => vi.useRealTimers());

describe("sliding portal session", () => {
  it("renews only when less than 4 hours remain", () => {
    const t = 1_000_000;
    expect(SALES_SESSION_MAX_AGE).toBe(12 * 3600);
    expect(SALES_SESSION_RENEW_BELOW_SECONDS).toBe(4 * 3600);
    expect(shouldRenewSalesSession(t + 5 * 3600, t)).toBe(false);
    expect(shouldRenewSalesSession(t + 4 * 3600, t)).toBe(false);
    expect(shouldRenewSalesSession(t + 4 * 3600 - 1, t)).toBe(true);
    expect(shouldRenewSalesSession(t + 60, t)).toBe(true);
    expect(shouldRenewSalesSession(t, t)).toBe(false);
  });

  it("re-issues the cookie for a session older than 8 hours, keeping session_version", async () => {
    mock.cookie.mockReturnValue({ value: issuedHoursAgo(9) });
    const response = await GET();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.user.id).toBe("user-a");
    const renewed = verifySalesSessionToken(newCookie(response));
    expect(renewed?.ver).toBe(3);
    expect(renewed?.sub).toBe("user-a");
    expect(renewed!.exp - now()).toBeGreaterThan(SALES_SESSION_MAX_AGE - 60);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("does not touch the cookie for a fresh session", async () => {
    mock.cookie.mockReturnValue({ value: issuedHoursAgo(2) });
    const response = await GET();
    expect(newCookie(response)).toBeUndefined();
    expect((await response.json()).user.id).toBe("user-a");
  });

  it("does not renew a revoked session (newer session_version)", async () => {
    mock.cookie.mockReturnValue({ value: issuedHoursAgo(9) });
    mock.single.mockResolvedValue({
      data: { ...user, session_version: 4 },
      error: null,
    });
    const response = await GET();
    expect(newCookie(response)).toBeUndefined();
    expect(await response.json()).toMatchObject({ user: null, redirectTo: "/sign-in" });
  });

  it("answers 200 with user null when signed out and 503 on a database error", async () => {
    mock.cookie.mockReturnValue(undefined);
    expect(await (await GET()).json()).toMatchObject({ user: null });
    mock.cookie.mockReturnValue({ value: issuedHoursAgo(1) });
    mock.single.mockResolvedValue({ data: null, error: { message: "offline" } });
    expect((await GET()).status).toBe(503);
  });
});
