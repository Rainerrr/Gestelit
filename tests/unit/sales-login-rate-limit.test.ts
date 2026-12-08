import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({
  createServiceSupabase: () => ({ rpc: mocks.rpc }),
}));
import {
  checkSalesLoginRateLimit,
  SALES_LOGIN_ACCOUNT_FAILURE_LIMIT,
  SALES_LOGIN_IP_FAILURE_LIMIT,
  salesLoginRateLimitKeys,
} from "@/lib/auth/sales-login-rate-limit";

const req = (ip: string) =>
  new Request("http://localhost/api/auth/login", {
    // The caller controls the leftmost entry; the proxy appends the real address.
    headers: { "x-forwarded-for": `203.0.113.66, ${ip}` },
  });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.rpc.mockResolvedValue({
    data: [{ allowed: true, retry_after_seconds: 0 }],
    error: null,
  });
});

describe("sales login rate limit", () => {
  it("keeps one office NAT from locking everyone out", () => {
    expect(SALES_LOGIN_IP_FAILURE_LIMIT).toBe(60);
    expect(SALES_LOGIN_ACCOUNT_FAILURE_LIMIT).toBe(8);
    // 25 failures on one account trip the account bucket long before the IP bucket.
    expect(25).toBeGreaterThan(SALES_LOGIN_ACCOUNT_FAILURE_LIMIT);
    expect(25).toBeLessThan(SALES_LOGIN_IP_FAILURE_LIMIT);
    // The database function caps any limit at 100.
    expect(SALES_LOGIN_IP_FAILURE_LIMIT).toBeLessThanOrEqual(100);
  });

  it("shares the IP key across accounts and normalises the account key", () => {
    const a = salesLoginRateLimitKeys(req("1.2.3.4"), "A@x.co");
    const b = salesLoginRateLimitKeys(req("1.2.3.4"), "b@x.co");
    const a2 = salesLoginRateLimitKeys(req("5.6.7.8"), "  a@x.co ");
    expect(a.ip).toBe(b.ip);
    expect(a.account).not.toBe(b.account);
    expect(a.account).toBe(a2.account);
    expect(a.ip).not.toBe(a2.ip);
    expect(a.ip).toMatch(/^[0-9a-f]{64}$/);
  });

  it("sends each bucket its own limit and requires both to pass", async () => {
    mocks.rpc
      .mockResolvedValueOnce({ data: [{ allowed: true, retry_after_seconds: 0 }], error: null })
      .mockResolvedValueOnce({ data: [{ allowed: false, retry_after_seconds: 600 }], error: null });
    const result = await checkSalesLoginRateLimit(req("1.2.3.4"), "a@x.co", "check");
    expect(mocks.rpc.mock.calls.map((c) => c[1].p_limit)).toEqual([60, 8]);
    expect(result).toEqual({ allowed: false, retryAfterSeconds: 600 });
  });
});
