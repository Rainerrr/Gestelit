import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ user: vi.fn(), scope: vi.fn(), activities: vi.fn(), summary: vi.fn() }));
vi.mock("@/lib/auth/sales-session", () => ({ getSalesSessionUser: mocks.user, requireSalesScope: mocks.scope }));
vi.mock("@/lib/data/sales-log", () => ({ fetchSalesUserActivities: mocks.activities, fetchSalesUserSummary: mocks.summary }));
import { GET as session } from "@/app/api/sales/auth/session/route";
import { GET as activities } from "@/app/api/sales/activity/route";

describe("sales read route failures", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.scope.mockResolvedValue({ id: "owner-id" });
    mocks.activities.mockResolvedValue({ rows: [], count: 0 });
    mocks.summary.mockResolvedValue({ weekCount: 0 });
  });
  it("returns a machine-readable expired session", async () => {
    mocks.user.mockResolvedValue(null);
    const response = await session();
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ user: null, error: "SALES_UNAUTHORIZED" });
  });
  it("does not turn database outages into logout responses", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      mocks.user.mockRejectedValue(new Error("database unavailable"));
      expect((await session()).status).toBe(503);
      mocks.activities.mockRejectedValue(new Error("database unavailable"));
      expect((await activities(new Request("http://localhost/api/sales/activity"))).status).toBe(503);
    } finally { log.mockRestore(); }
  });
  it.each([["SALES_UNAUTHORIZED", 401], ["SALES_FORBIDDEN", 403]])("preserves %s status", async (code, status) => {
    mocks.scope.mockRejectedValue(new Error(String(code)));
    const response = await activities(new Request("http://localhost/api/sales/activity"));
    expect(response.status).toBe(status);
    expect(mocks.activities).not.toHaveBeenCalled();
  });
  it("reads activities and summary using the authenticated owner", async () => {
    expect((await activities(new Request("http://localhost/api/sales/activity"))).status).toBe(200);
    expect(mocks.activities).toHaveBeenCalledWith("owner-id", expect.any(Object));
    expect(mocks.summary).toHaveBeenCalledWith("owner-id");
  });
});
