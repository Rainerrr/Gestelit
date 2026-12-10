import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ order: [] as string[], fail: new Set<string>() }));

vi.mock("@/lib/data/notifications", () => ({
  cleanupOldNotifications: async () => {
    calls.order.push("cleanup");
    if (calls.fail.has("cleanup")) throw new Error("CLEANUP_NOTIFICATIONS_FAILED");
  },
  checkDueJobsAndNotify: async () => {
    calls.order.push("dueJobs");
    if (calls.fail.has("dueJobs")) throw new Error("CHECK_DUE_JOBS_FAILED");
  },
}));
vi.mock("@/lib/data/maintenance", () => ({
  checkMaintenanceDueNotifications: async () => {
    calls.order.push("maintenance");
    if (calls.fail.has("maintenance")) throw new Error("MAINTENANCE_FAILED");
  },
}));

vi.mock("@/lib/data/bina-sync-history", () => ({
  pruneBinaSyncHistory: async () => {
    calls.order.push("syncHistory");
    if (calls.fail.has("syncHistory")) throw new Error("PRUNE_BINA_SYNC_HISTORY_FAILED");
  },
}));

import { GET, POST } from "@/app/api/cron/admin-notifications/route";

const SECRET = "c".repeat(32);
const request = (authorization?: string, method = "POST") =>
  new Request("http://x/api/cron/admin-notifications", { method, headers: authorization ? { authorization } : {} });

describe("admin notifications cron (replaces the page-view POSTs, R14)", () => {
  beforeEach(() => {
    calls.order = [];
    calls.fail = new Set();
    vi.stubEnv("CRON_SECRET", SECRET);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.spyOn(console, "error").mockRestore();
  });

  it("refuses a missing or wrong bearer and runs nothing", async () => {
    expect((await POST(request())).status).toBe(401);
    expect((await GET(request("Bearer wrong", "GET"))).status).toBe(401);
    expect(calls.order).toEqual([]);
  });

  it("fails closed without a configured secret", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await POST(request(`Bearer ${SECRET}`))).status).toBe(401);
    expect(calls.order).toEqual([]);
  });

  it("runs cleanup, due-jobs, maintenance checks and the sync-history retention with the right bearer", async () => {
    const response = await POST(request(`Bearer ${SECRET}`));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, steps: { cleanup: "ok", dueJobs: "ok", maintenance: "ok", syncHistory: "ok" } });
    expect(calls.order).toEqual(["cleanup", "dueJobs", "maintenance", "syncHistory"]);
  });

  it("runs every step even when one fails, and reports 500", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    calls.fail.add("dueJobs");
    const response = await GET(request(`Bearer ${SECRET}`, "GET"));
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ ok: false, steps: { cleanup: "ok", dueJobs: "failed", maintenance: "ok", syncHistory: "ok" } });
    expect(calls.order).toEqual(["cleanup", "dueJobs", "maintenance", "syncHistory"]);
  });
});
