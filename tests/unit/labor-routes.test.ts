import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  jobLabor: vi.fn(),
  workerDays: vi.fn(),
  rates: vi.fn(),
  settings: vi.fn(),
}));
vi.mock("@/lib/auth/permissions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/permissions")>()),
  requireAdminPassword: mocks.auth,
}));
vi.mock("@/lib/data/labor-report", () => ({ fetchJobLabor: mocks.jobLabor, fetchWorkerComparison: vi.fn() }));
vi.mock("@/lib/data/attendance-reconciliation", () => ({ fetchWorkerDays: mocks.workerDays, reconcileAttendance: vi.fn() }));
vi.mock("@/lib/data/attendance", () => ({
  fetchHourlyRates: mocks.rates,
  fetchHrSettings: mocks.settings,
  updateHrSettings: vi.fn(),
  setHourlyRate: vi.fn(),
}));
vi.mock("@/lib/supabase/client", () => ({ createServiceSupabase: () => { throw new Error("no database in unit tests"); } }));

import { GET as getJobs } from "@/app/api/admin/labor/jobs/route";
import { GET as getWorkerDay } from "@/app/api/admin/labor/worker-day/route";
import { GET as getRates } from "@/app/api/admin/hr/rates/route";
import { GET as getSettings } from "@/app/api/admin/hr/settings/route";
import { GET as getAttendance } from "@/app/api/admin/hr/attendance/route";

const req = (path: string) => new Request(`https://example.test${path}`);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.jobLabor.mockResolvedValue([]);
  mocks.workerDays.mockResolvedValue([]);
});

describe("labour and HR routes", () => {
  it("adds labour cost only for HR access", async () => {
    mocks.auth.mockResolvedValue({ user: { id: "a", portal_role: "admin" } });
    const admin = await getJobs(req("/api/admin/labor/jobs?from=2026-12-01&to=2026-12-07"));
    expect(admin.status).toBe(200);
    expect(mocks.jobLabor).toHaveBeenLastCalledWith({ from: "2026-12-01", to: "2026-12-07" }, { includeCost: true });

    // A role that may use an admin API but has no HR access never gets cost.
    mocks.auth.mockResolvedValue({ user: { id: "p", portal_role: "purchasing" } });
    const other = await getJobs(req("/api/admin/labor/jobs?from=2026-12-01&to=2026-12-07"));
    expect((await other.json()).includeCost).toBe(false);
    expect(mocks.jobLabor).toHaveBeenLastCalledWith({ from: "2026-12-01", to: "2026-12-07" }, { includeCost: false });
  });

  it.each([
    ["worker day", () => getWorkerDay(req("/api/admin/labor/worker-day"))],
    ["rates", () => getRates(req("/api/admin/hr/rates"))],
    ["settings", () => getSettings(req("/api/admin/hr/settings"))],
    ["attendance", () => getAttendance(req("/api/admin/hr/attendance"))],
  ])("refuses %s without HR access", async (_name, call) => {
    mocks.auth.mockResolvedValue({ user: { id: "p", portal_role: "purchasing" } });
    const response = await call();
    expect(response.status).toBe(403);
    expect(mocks.rates).not.toHaveBeenCalled();
    expect(mocks.workerDays).not.toHaveBeenCalled();
    expect(mocks.settings).not.toHaveBeenCalled();
  });

  it("rejects an unbounded or reversed range", async () => {
    mocks.auth.mockResolvedValue({ user: { id: "a", portal_role: "admin" } });
    expect((await getWorkerDay(req("/api/admin/labor/worker-day?from=2025-01-01&to=2026-12-01"))).status).toBe(400);
    expect((await getJobs(req("/api/admin/labor/jobs?from=2026-12-07&to=2026-12-01"))).status).toBe(400);
  });
});
