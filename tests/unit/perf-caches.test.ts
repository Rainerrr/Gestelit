import { beforeEach, describe, expect, it, vi } from "vitest";
import { cached, cacheKey, invalidatePrefix, invalidateTags } from "@/lib/server/ttl-cache";
import { cachedBina, invalidateBinaCache, invalidateProcurementReads } from "@/lib/server/bina-cache";
import { createSalesSessionToken } from "@/lib/auth/session-token";

const mock = vi.hoisted(() => ({ cookie: vi.fn(), single: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: mock.cookie }) }));
vi.mock("@/lib/supabase/client", () => ({
  createServiceSupabase: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mock.single }) }) }) }),
}));
import { getPortalSessionUser } from "@/lib/auth/portal-session";
import { invalidateAuthCache } from "@/lib/auth/auth-cache";

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
};

describe("server ttl cache", () => {
  it("coalesces concurrent reads and serves the value until the TTL", async () => {
    vi.useFakeTimers();
    const load = vi.fn(async () => 1);
    const [a, b] = await Promise.all([cached("k", { ttlMs: 100 }, load), cached("k", { ttlMs: 100 }, load)]);
    expect([a, b]).toEqual([1, 1]);
    expect(load).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(101);
    expect(await cached("k", { ttlMs: 100 }, async () => 2)).toBe(2);
    vi.useRealTimers();
  });

  it("never keeps a failure", async () => {
    await expect(cached("f", { ttlMs: 1000 }, async () => Promise.reject(new Error("down")))).rejects.toThrow("down");
    expect(await cached("f", { ttlMs: 1000 }, async () => "ok")).toBe("ok");
  });

  it("drops tagged entries, and a load running during the invalidation is answered but not kept", async () => {
    expect(await cached("a", { ttlMs: 60_000, tags: ["bina"] }, async () => "old")).toBe("old");
    const slow = deferred<string>();
    const running = cached("b", { ttlMs: 60_000, tags: ["bina"] }, () => slow.promise);
    invalidateTags(["bina"]);
    slow.resolve("before-write");
    expect(await running).toBe("before-write");
    expect(await cached("a", { ttlMs: 60_000, tags: ["bina"] }, async () => "new")).toBe("new");
    expect(await cached("b", { ttlMs: 60_000, tags: ["bina"] }, async () => "after-write")).toBe("after-write");
  });

  it("a procurement write clears procurement, paper and the admin dashboard, not finance", async () => {
    for (const name of ["procurement", "paper", "admin-dashboard", "finance"]) expect(await cachedBina(name, {}, async () => "old")).toBe("old");
    invalidateProcurementReads();
    for (const name of ["procurement", "paper", "admin-dashboard"]) expect(await cachedBina(name, {}, async () => "new")).toBe("new");
    expect(await cachedBina("finance", {}, async () => "new")).toBe("old");
  });

  it("keys hold every parameter, in any order", () => {
    expect(cacheKey("bina:finance", { b: 1, a: "x" })).toBe(cacheKey("bina:finance", { a: "x", b: 1 }));
    expect(cacheKey("bina:finance", { a: "x" })).not.toBe(cacheKey("bina:finance", { a: "y" }));
  });

  it("BINA reads are cleared by the sync's prefix clear and by a procurement write", async () => {
    expect(await cachedBina("finance", { kind: "x" }, async () => 1)).toBe(1);
    expect(await cachedBina("finance", { kind: "x" }, async () => 2)).toBe(1);
    invalidatePrefix("bina:"); // what POST /api/bina/sync does (clearMemoryCache("bina:"))
    expect(await cachedBina("finance", { kind: "x" }, async () => 3)).toBe(3);
    expect(await cached("bina:procurement:[1]", { ttlMs: 60_000 }, async () => "p1")).toBe("p1");
    invalidateBinaCache("bina:procurement");
    expect(await cached("bina:procurement:[1]", { ttlMs: 60_000 }, async () => "p2")).toBe("p2");
    expect(await cachedBina("finance", { kind: "x" }, async () => 4)).toBe(3);
  });
});

describe("auth row cache (getPortalSession)", () => {
  const user = { id: "user-a", email: "a@example.test", full_name: "A", phone: null, is_active: true, portal_role: "admin", session_version: 3 };
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.ADMIN_SESSION_SECRET = "test-secret";
    mock.cookie.mockReturnValue({ value: createSalesSessionToken(user) });
    mock.single.mockResolvedValue({ data: user, error: null });
  });

  it("reads the row once for repeated requests", async () => {
    await getPortalSessionUser();
    await getPortalSessionUser();
    expect(mock.single).toHaveBeenCalledTimes(1);
  });

  it("a write in the app (invalidateAuthCache) revokes on the next request", async () => {
    expect(await getPortalSessionUser()).not.toBeNull();
    mock.single.mockResolvedValue({ data: { ...user, is_active: false, session_version: 4 }, error: null });
    invalidateAuthCache(user.id);
    expect(await getPortalSessionUser()).toBeNull();
  });

  it("a token newer than the cached row reads the row again", async () => {
    expect(await getPortalSessionUser()).not.toBeNull();
    mock.single.mockResolvedValue({ data: { ...user, session_version: 4 }, error: null });
    mock.cookie.mockReturnValue({ value: createSalesSessionToken({ ...user, session_version: 4 }) });
    expect((await getPortalSessionUser())?.session_version).toBe(4);
    expect(mock.single).toHaveBeenCalledTimes(2);
  });

  it("an old token against a newer cached row stays revoked", async () => {
    mock.single.mockResolvedValue({ data: { ...user, session_version: 4 }, error: null });
    mock.cookie.mockReturnValue({ value: createSalesSessionToken({ ...user, session_version: 4 }) });
    expect(await getPortalSessionUser()).not.toBeNull();
    mock.cookie.mockReturnValue({ value: createSalesSessionToken(user) });
    expect(await getPortalSessionUser()).toBeNull();
  });

  it("never caches a database error (fails closed, then recovers)", async () => {
    mock.single.mockResolvedValueOnce({ data: null, error: { message: "down" } });
    await expect(getPortalSessionUser()).rejects.toThrow("AUTHORIZATION_UNAVAILABLE");
    expect(await getPortalSessionUser()).not.toBeNull();
  });
});
