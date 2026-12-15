// @vitest-environment jsdom
import { renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  jobs: vi.fn(),
  other: vi.fn(() => new Promise(() => {})),
}));
vi.mock("@/lib/api/admin-management", () => ({
  fetchJobsAdminApi: mocks.jobs,
  fetchMalfunctionReportsAdminApi: mocks.other,
  fetchRecentSessionsAdminApi: mocks.other,
}));
vi.mock("@/lib/client-cache/fetch-json", () => ({ getJsonShared: mocks.other }));
import { useFloorData } from "@/app/admin/jobs/_components/use-floor-data";

it("shows factory jobs while progress, reports and session history are still loading", async () => {
  mocks.jobs.mockResolvedValue({
    jobs: [{ job: { id: "job-one", job_number: "27421", customer_name: "לקוח לבדיקה" }, isCompleted: false }],
  });
  const { result } = renderHook(() => useFloorData({ enabled: true, sessionsSince: "2026-12-01" }));
  await waitFor(() => expect(result.current.rows).toHaveLength(1));
  expect(result.current.loading).toBe(false);
  expect(result.current.refreshing).toBe(true);
  expect(result.current.sessionsFailed).toBe(true);
  expect(result.current.rows[0]).toMatchObject({ openMalfunctions: null, activeSessions: null });
});
