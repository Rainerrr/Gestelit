"use client";

import { useCallback, useEffect, useMemo } from "react";
import { useCached } from "@/lib/client-cache/use-cached";
import { getJsonShared } from "@/lib/client-cache/fetch-json";
import {
  fetchJobsAdminApi,
  fetchMalfunctionReportsAdminApi,
  fetchRecentSessionsAdminApi,
} from "@/lib/api/admin-management";
import type { LiveJobProgress } from "@/lib/types";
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
const fetchOverview = (signal: AbortSignal) => getJsonShared<OverviewPayload>("/api/admin/dashboard/overview", { signal });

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

/** The primary job list and its optional columns have independent request states. */
export function useFloorData({ enabled, sessionsSince }: { enabled: boolean; sessionsSince: string }): FloorData {
  const jobs = useCached(enabled ? "floor:jobs" : null, () => fetchJobsAdminApi({ status: "all" }));
  const overview = useCached(enabled ? "floor:overview" : null, fetchOverview);
  const malfunctions = useCached(enabled ? "floor:malfunctions" : null, () => fetchMalfunctionReportsAdminApi());
  const sessions = useCached(enabled ? `floor:sessions:${sessionsSince}` : null, () =>
    fetchRecentSessionsAdminApi({ since: new Date(`${sessionsSince}T00:00:00`), limit: SESSION_LIMIT }));

  const reloadJobs = jobs.revalidate;
  const reloadOverview = overview.revalidate;
  const reloadMalfunctions = malfunctions.revalidate;
  const reloadSessions = sessions.revalidate;
  const refresh = useCallback(() => {
    void reloadJobs();
    void reloadOverview();
    void reloadMalfunctions();
    void reloadSessions();
  }, [reloadJobs, reloadOverview, reloadMalfunctions, reloadSessions]);

  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) refresh();
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [enabled, refresh]);

  const rows = useMemo(() => jobs.data ? buildFloorRows({
    jobs: jobs.data.jobs,
    progress: overview.data ? overview.data.jobs ?? [] : null,
    scheduledIds: new Set((overview.data?.scheduled ?? []).map((job) => job.id)),
    malfunctions: malfunctions.data?.stations.flatMap((station) => station.reports) ?? null,
    sessions: sessions.data?.sessions ?? null,
  }) : [], [jobs.data, overview.data, malfunctions.data, sessions.data]);

  return {
    rows,
    loading: jobs.loading,
    refreshing: jobs.refreshing || Boolean(jobs.data && (overview.pending || malfunctions.pending || sessions.pending)),
    error: jobs.error !== undefined && !jobs.pending ? "לא הצלחנו לטעון את העבודות." : null,
    routeFailed: !overview.data && overview.error !== undefined,
    sessionsFailed: !sessions.data,
    sessionsCapped: (sessions.data?.sessions.length ?? 0) >= SESSION_LIMIT,
    fetchedAt: jobs.updatedAt ? new Date(jobs.updatedAt) : null,
    reload: refresh,
  };
}
