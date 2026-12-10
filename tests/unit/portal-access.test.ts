import { beforeEach, describe, it, expect, vi } from "vitest";
import {
  canOpenPage,
  canUseAdminApi,
  canUseAiTool,
  landingForRole,
} from "@/lib/auth/portal-policy";
import {
  createSalesSessionToken,
  verifySalesSessionToken,
} from "@/lib/auth/session-token";
import crypto from "node:crypto";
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
import {
  assertSameOrigin,
  getPortalSessionUser,
} from "@/lib/auth/portal-session";
import { requireAdminPassword } from "@/lib/auth/permissions";
const user = {
  id: "user-a",
  email: "a@example.test",
  full_name: "A",
  phone: null,
  is_active: true,
  portal_role: "sales",
  session_version: 3,
};
beforeEach(() => {
  vi.clearAllMocks();
  process.env.ADMIN_SESSION_SECRET = "test-secret";
  mock.cookie.mockReturnValue({ value: createSalesSessionToken(user) });
  mock.single.mockResolvedValue({ data: user, error: null });
});
describe("module access boundaries", () => {
  it("lands each role in the right workspace", () => {
    expect(landingForRole("sales")).toBe("/sales");
    expect(landingForRole("purchasing")).toBe("/purchasing");
    expect(landingForRole("admin")).toBe("/admin");
  });
  it.each(["/admin", "/admin/users", "/admin/bina", "/purchasing"])(
    "sales cannot open %s",
    (path) => expect(canOpenPage("sales", path)).toBe(false),
  );
  it("purchasing cannot reach sales or administrative pages", () => {
    expect(canOpenPage("purchasing", "/sales")).toBe(false);
    expect(canOpenPage("purchasing", "/admin/operations")).toBe(false);
    expect(canOpenPage("purchasing", "/purchasing")).toBe(true);
  });
  it.each([
    "/api/admin/users",
    "/api/admin/bina/work-orders",
    "/api/admin/operations",
    "/api/admin/operations?view=other",
  ])("denies purchasing access to %s", (path) =>
    expect(
      canUseAdminApi("purchasing", new Request("https://x.test" + path)),
    ).toBe(false),
  );
  it("lets purchasing read open invoices and BINA freshness (admin UX spec F0), never write them", () => {
    expect(canUseAdminApi("purchasing", new Request("https://x.test/api/admin/bina/finance"))).toBe(true);
    expect(canUseAdminApi("purchasing", new Request("https://x.test/api/admin/bina/sync-status"))).toBe(true);
    expect(canUseAdminApi("purchasing", new Request("https://x.test/api/admin/bina/finance", { method: "POST" }))).toBe(false);
    expect(canOpenPage("purchasing", "/purchasing/finance")).toBe(true);
    expect(canOpenPage("purchasing", "/alerts")).toBe(true);
    expect(canOpenPage("sales", "/purchasing/finance")).toBe(false);
    expect(canOpenPage("purchasing", "/admin/hr/attendance")).toBe(false);
    expect(canOpenPage("admin", "/admin/session/abc")).toBe(true);
  });
  it("allows purchasing reports and exports, never operations writes", () => {
    expect(
      canUseAdminApi(
        "purchasing",
        new Request(
          "https://x.test/api/admin/operations?view=procurement&export=xlsx",
        ),
      ),
    ).toBe(true);
    expect(
      canUseAdminApi(
        "purchasing",
        new Request("https://x.test/api/admin/operations?view=procurement", {
          method: "POST",
        }),
      ),
    ).toBe(false);
  });
  it("lets purchasing read supplier capabilities (spec §5.15), never write them or read the operations workspace", () => {
    expect(canUseAdminApi("purchasing", new Request("https://x.test/api/admin/operations?view=capabilities"))).toBe(true);
    expect(canUseAdminApi("purchasing", new Request("https://x.test/api/admin/operations?view=capabilities", { method: "POST" }))).toBe(false);
    expect(canUseAdminApi("purchasing", new Request("https://x.test/api/admin/operations", { method: "POST" }))).toBe(false);
    expect(canUseAdminApi("purchasing", new Request("https://x.test/api/admin/operations"))).toBe(false);
    expect(canUseAdminApi("sales", new Request("https://x.test/api/admin/operations?view=capabilities"))).toBe(false);
  });
  it("rejects tool and query-plan escalation independently of prompt", () => {
    expect(
      canUseAiTool("purchasing", "query_analytics", { dataset: "finance" }),
    ).toBe(false);
    expect(canUseAiTool("purchasing", "get_bina_overview")).toBe(false);
    expect(canUseAiTool("sales", "get_procurement_analysis")).toBe(false);
    expect(
      canUseAiTool("purchasing", "query_analytics", { dataset: "purchasing" }),
    ).toBe(true);
  });
});
describe("live account authorization", () => {
  it("accepts a matching current account version", async () =>
    expect(await getPortalSessionUser()).toEqual(user));
  it("revokes an old token after a role/password update", async () => {
    mock.single.mockResolvedValue({
      data: { ...user, session_version: 4 },
      error: null,
    });
    expect(await getPortalSessionUser()).toBeNull();
  });
  it("revokes inactive accounts", async () => {
    mock.single.mockResolvedValue({
      data: { ...user, is_active: false },
      error: null,
    });
    expect(await getPortalSessionUser()).toBeNull();
  });
  it("fails closed on database errors", async () => {
    mock.single.mockResolvedValue({
      data: null,
      error: { message: "offline" },
    });
    await expect(getPortalSessionUser()).rejects.toThrow(
      "AUTHORIZATION_UNAVAILABLE",
    );
  });
  it("rejects a valid old-format cookie without a revocation version", () => {
    const payload = Buffer.from(
      JSON.stringify({
        v: 1,
        sub: user.id,
        email: user.email,
        name: user.full_name,
        exp: Math.floor(Date.now() / 1000) + 600,
      }),
    ).toString("base64url");
    const sig = crypto
      .createHmac("sha256", "test-secret")
      .update(payload)
      .digest("base64url");
    expect(verifySalesSessionToken(payload + "." + sig)).toBeNull();
  });
  it("rejects shared admin password even when correct", async () => {
    mock.cookie.mockReturnValue(undefined);
    process.env.ADMIN_PASSWORD = "old-admin";
    await expect(
      requireAdminPassword(
        new Request("https://x.test/api/admin/users", {
          headers: { "X-Admin-Password": "old-admin" },
        }),
      ),
    ).rejects.toThrow("Sign in required");
  });
  it("rejects a sales account on a direct admin request", async () => {
    await expect(
      requireAdminPassword(new Request("https://x.test/api/admin/users")),
    ).rejects.toThrow("Module access denied");
  });
  it("allows only the purchasing report for a purchasing account", async () => {
    mock.single.mockResolvedValue({
      data: { ...user, portal_role: "purchasing" },
      error: null,
    });
    await expect(
      requireAdminPassword(
        new Request("https://x.test/api/admin/operations?view=procurement"),
      ),
    ).resolves.toHaveProperty("user.id", "user-a");
    await expect(
      requireAdminPassword(new Request("https://x.test/api/admin/users")),
    ).rejects.toThrow("Module access denied");
  });
});
it("does not use the former shared admin password as a signing key", () => {
  const previous = process.env.ADMIN_SESSION_SECRET;
  delete process.env.ADMIN_SESSION_SECRET;
  process.env.SUPABASE_SERVICE_ROLE_KEY =
    "server-only-high-entropy-master-key-for-test";
  process.env.ADMIN_PASSWORD = "known-shared-password";
  try {
    const token = createSalesSessionToken(user);
    const payload = token.split(".")[0];
    const forged =
      payload +
      "." +
      crypto
        .createHmac("sha256", "known-shared-password")
        .update(payload)
        .digest("base64url");
    expect(verifySalesSessionToken(forged)).toBeNull();
    expect(verifySalesSessionToken(token)?.sub).toBe(user.id);
  } finally {
    process.env.ADMIN_SESSION_SECRET = previous;
  }
});

it("accepts the browser origin behind Next.js hostname normalization", () => {
  expect(() =>
    assertSameOrigin(
      new Request("http://localhost:3079/api/auth/login", {
        headers: {
          host: "127.0.0.1:3079",
          origin: "http://127.0.0.1:3079",
          "sec-fetch-site": "same-origin",
        },
      }),
    ),
  ).not.toThrow();
  expect(() =>
    assertSameOrigin(
      new Request("http://localhost:3079/api/auth/login", {
        headers: { host: "127.0.0.1:3079", origin: "https://other.test" },
      }),
    ),
  ).toThrow("ORIGIN_FORBIDDEN");
});
