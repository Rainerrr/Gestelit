import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * P2 hardening and the P3 bind/validate bypass: worker routes never create jobs and never
 * hand out or bind a job whose release date has not started.
 */
const mocks = vi.hoisted(() => ({
  findJobByNumber: vi.fn(),
  getOrCreateJob: vi.fn(),
  createSession: vi.fn(),
  closeActiveSessionsForWorker: vi.fn(),
  isStationOccupied: vi.fn(),
  bindJobItemToSession: vi.fn(),
  jobHasJobItems: vi.fn(),
  releaseAt: null as string | null,
}));

vi.mock("@/lib/data/jobs", () => ({ findJobByNumber: mocks.findJobByNumber, getOrCreateJob: mocks.getOrCreateJob }));
vi.mock("@/lib/data/sessions", () => ({
  createSession: mocks.createSession,
  closeActiveSessionsForWorker: mocks.closeActiveSessionsForWorker,
  bindJobItemToSession: mocks.bindJobItemToSession,
}));
vi.mock("@/lib/data/stations", () => ({ isStationOccupied: mocks.isStationOccupied, isStationAllowedForJobAndWorker: vi.fn(async () => true) }));
vi.mock("@/lib/data/job-items", () => ({ jobHasJobItems: mocks.jobHasJobItems, resolveJobItemForStation: vi.fn() }));
vi.mock("@/lib/data/status-definitions", () => ({ getProtectedStatusDefinition: vi.fn(async () => ({ id: "stop" })) }));
vi.mock("@/lib/auth/permissions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/permissions")>()),
  requireWorkerOwnership: vi.fn(async () => undefined),
  requireWorker: vi.fn(async () => ({ id: "worker-1" })),
}));
vi.mock("@/lib/supabase/client", () => ({
  createServiceSupabase: () => ({
    from: () => {
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.maybeSingle = async () => ({ data: { id: "job-1", release_at: mocks.releaseAt }, error: null });
      return chain;
    },
  }),
}));

import { POST as postJobs } from "@/app/api/jobs/route";
import { GET as validateJob } from "@/app/api/jobs/validate/route";
import { POST as bindJobItem } from "@/app/api/sessions/bind-job-item/route";
import { POST as createSessionRoute } from "@/app/api/sessions/route";
import { releaseCutoff } from "@/lib/data/job-release";

const post = (url: string, body: unknown) =>
  new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

const tomorrow = () => releaseCutoff(new Date()).toISOString();

beforeEach(() => {
  vi.clearAllMocks();
  mocks.releaseAt = null;
  mocks.isStationOccupied.mockResolvedValue({ occupied: false });
  mocks.createSession.mockResolvedValue({ id: "session-1" });
  mocks.bindJobItemToSession.mockResolvedValue({ session: { id: "session-1" }, newStatusEventId: null });
});

describe("POST /api/jobs (legacy worker entry)", () => {
  const body = { workerId: "worker-1", stationId: "station-1", jobNumber: "99999" };

  it("returns 404 for an unknown number and creates nothing", async () => {
    mocks.findJobByNumber.mockResolvedValue(null);
    const response = await postJobs(post("http://local/api/jobs", body));
    expect(response.status).toBe(404);
    expect((await response.json()).error).toBe("JOB_NOT_FOUND");
    expect(mocks.getOrCreateJob).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
    expect(mocks.closeActiveSessionsForWorker).not.toHaveBeenCalled();
  });

  it("refuses a job whose release date has not started", async () => {
    mocks.findJobByNumber.mockResolvedValue({ id: "job-1", job_number: "99999", release_at: tomorrow() });
    const response = await postJobs(post("http://local/api/jobs", body));
    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe("JOB_NOT_RELEASED");
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("starts a session on a released job", async () => {
    mocks.findJobByNumber.mockResolvedValue({ id: "job-1", job_number: "99999", release_at: null });
    const response = await postJobs(post("http://local/api/jobs", body));
    expect(response.status).toBe(200);
    expect(mocks.createSession).toHaveBeenCalledWith(expect.objectContaining({ job_id: "job-1" }));
  });
});

describe("GET /api/jobs/validate", () => {
  it("does not reveal a scheduled job to the worker app", async () => {
    mocks.findJobByNumber.mockResolvedValue({ id: "job-1", job_number: "1003", release_at: tomorrow() });
    const body = await (await validateJob(new Request("http://local/api/jobs/validate?jobNumber=1003"))).json();
    expect(body).toEqual({ exists: false, reason: "JOB_NOT_RELEASED" });
  });

  it("returns a released job", async () => {
    mocks.findJobByNumber.mockResolvedValue({ id: "job-1", job_number: "1001", release_at: null });
    const body = await (await validateJob(new Request("http://local/api/jobs/validate?jobNumber=1001"))).json();
    expect(body.exists).toBe(true);
  });
});

describe("POST /api/sessions/bind-job-item", () => {
  const body = { sessionId: "session-1", jobId: "job-1", jobItemId: "item-1", jobItemStepId: "step-1" };

  it("refuses to bind a scheduled job even when the ids are typed in directly", async () => {
    mocks.releaseAt = tomorrow();
    const response = await bindJobItem(post("http://local/api/sessions/bind-job-item", body));
    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe("JOB_NOT_RELEASED");
    expect(mocks.bindJobItemToSession).not.toHaveBeenCalled();
  });

  it("binds a released job", async () => {
    const response = await bindJobItem(post("http://local/api/sessions/bind-job-item", body));
    expect(response.status).toBe(200);
    expect(mocks.bindJobItemToSession).toHaveBeenCalledOnce();
  });
});

describe("POST /api/sessions", () => {
  it("refuses to open a session on a scheduled job", async () => {
    mocks.releaseAt = tomorrow();
    const response = await createSessionRoute(post("http://local/api/sessions", { workerId: "worker-1", stationId: "station-1", jobId: "job-1" }));
    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe("JOB_NOT_RELEASED");
    expect(mocks.jobHasJobItems).not.toHaveBeenCalled();
  });
});
