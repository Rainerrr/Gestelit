"use client";

import { useCallback, useEffect, useMemo } from "react";
import { useCached } from "@/lib/client-cache/use-cached";
import { getJsonShared } from "@/lib/client-cache/fetch-json";
import {
  fetchJobsAdminApi,
  fetchMalfunctionReportsAdminApi,
  fetchRecentSessionsAdminApi,
} from "@/lib/api/admin-management";
import type { JobWithStats } from "@/lib/data/jobs";
import type { CompletedSession } from "@/lib/data/admin-dashboard";
import type { LiveJobProgress, ReportWithDetails } from "@/lib/types";
import { buildFloorRows, type FloorRow } from "./floor-data";

/**
 * Loads the floor board (admin spec §5.4 "Data"). Read-only GETs; nothing is POSTed on view (R14).
 * The jobs list is the backbone: if it fails the table shows the inline error. The other three feeds degrade one
 * column each ("—" with a tooltip), never to "0/0".
 * Refreshes every 60 s while the tab is visible; a refetch keeps the old rows and shows "מרענן…".
 */

type OverviewPayload = { jobs?: LiveJobProgress[]; scheduled?: Array<{ id: string }>; fetchedAt?: string };

const SESSION_LIMIT = 1000;
const REFRESH_MS = 60_000;

/** Shared with היום (the same GET in flight or just answered is made once). */
const fetchOverview = () => getJsonShared<OverviewPayload>("/api/admin/dashboard/overview");

export type FloorData = {
  rows: FloorRow[];
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  routeFailed: boolean;
  sessionsFailed: boolean;
  /** True when the shift window hit the fetch cap (totals cover the latest SESSION_LIMIT shifts only). */
  sessionsCapped: boolean;
  fetchedAt: Date | null;
  reload: () => void;
};

type FloorLoad = {
  jobs: JobWithStats[];
  progress: LiveJobProgress[] | null;
  scheduledIds: Set<string>;
  malfunctions: ReportWithDetails[] | null;
  sessions: CompletedSession[] | null;
  fetchedAt: Date;
};

/** One load of the four feeds. The jobs list failing fails the load (the old rows stay); the rest degrade to null. */
async function loadFloor(sessionsSince: string): Promise<FloorLoad> {
  const since = new Date(`${sessionsSince}T00:00:00`);
  const [jobsResult, overviewResult, malfunctionResult, sessionsResult] = await Promise.allSettled([
    fetchJobsAdminApi({ status: "all" }),
    fetchOverview(),
    fetchMalfunctionReportsAdminApi(),
    fetchRecentSessionsAdminApi({ since, limit: SESSION_LIMIT }),
  ]);
  if (jobsResult.status !== "fulfilled") throw jobsResult.reason;
  return {
    jobs: jobsResult.value.jobs,
    progress: overviewResult.status === "fulfilled" ? overviewResult.value.jobs ?? [] : null,
    scheduledIds: new Set(overviewResult.status === "fulfilled" ? (overviewResult.value.scheduled ?? []).map((job) => job.id) : []),
    malfunctions: malfunctionResult.status === "fulfilled" ? malfunctionResult.value.stations.flatMap((station) => station.reports) : null,
    sessions: sessionsResult.status === "fulfilled" ? sessionsResult.value.sessions : null,
    fetchedAt: new Date(),
  };
}

/** Cached (lib/client-cache, perf Dec 2026): reopening עבודות shows the last board at once and revalidates it. */
export function useFloorData({ enabled, sessionsSince }: { enabled: boolean; sessionsSince: string }): FloorData {
  const state = useCached<FloorLoad>(enabled ? `floor:${sessionsSince}` : null, () => loadFloor(sessionsSince));
  const { revalidate } = state;
  const refresh = useCallback(() => void revalidate(), [revalidate]);

  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) refresh();
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [enabled, refresh]);

  const data = state.data;
  const rows = useMemo(
    () => (data ? buildFloorRows({ jobs: data.jobs, progress: data.progress, scheduledIds: data.scheduledIds, malfunctions: data.malfunctions, sessions: data.sessions }) : []),
    [data],
  );

  return {
    rows,
    loading: state.loading,
    refreshing: state.refreshing,
    error: state.error !== undefined && !state.pending ? "לא הצלחנו לטעון את העבודות." : null,
    routeFailed: Boolean(data) && data!.progress === null,
    sessionsFailed: Boolean(data) && data!.sessions === null,
    sessionsCapped: (data?.sessions?.length ?? 0) >= SESSION_LIMIT,
    fetchedAt: data?.fetchedAt ?? null,
    reload: refresh,
  };
}
