"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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

async function fetchOverview(signal?: AbortSignal): Promise<OverviewPayload> {
  const response = await fetch("/api/admin/dashboard/overview", { credentials: "include", cache: "no-store", signal });
  if (!response.ok) throw new Error("OVERVIEW_FAILED");
  return response.json();
}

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

export function useFloorData({ enabled, sessionsSince }: { enabled: boolean; sessionsSince: string }): FloorData {
  const [jobs, setJobs] = useState<JobWithStats[] | null>(null);
  const [progress, setProgress] = useState<LiveJobProgress[] | null>(null);
  const [scheduledIds, setScheduledIds] = useState<Set<string>>(() => new Set());
  const [malfunctions, setMalfunctions] = useState<ReportWithDetails[] | null>(null);
  const [sessions, setSessions] = useState<CompletedSession[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [routeFailed, setRouteFailed] = useState(false);
  const [sessionsFailed, setSessionsFailed] = useState(false);
  const [fetchedAt, setFetchedAt] = useState<Date | null>(null);
  const request = useRef(0);
  const hasData = useRef(false);

  const load = useCallback(async () => {
    const id = ++request.current;
    const since = new Date(`${sessionsSince}T00:00:00`);
    const [jobsResult, overviewResult, malfunctionResult, sessionsResult] = await Promise.allSettled([
      fetchJobsAdminApi({ status: "all" }),
      fetchOverview(),
      fetchMalfunctionReportsAdminApi(),
      fetchRecentSessionsAdminApi({ since, limit: SESSION_LIMIT }),
    ]);
    if (id !== request.current) return;

    if (jobsResult.status === "fulfilled") {
      setJobs(jobsResult.value.jobs);
      setError(null);
      hasData.current = true;
    } else {
      setError("לא הצלחנו לטעון את העבודות.");
    }
    if (overviewResult.status === "fulfilled") {
      setProgress(overviewResult.value.jobs ?? []);
      setScheduledIds(new Set((overviewResult.value.scheduled ?? []).map((job) => job.id)));
      setRouteFailed(false);
    } else {
      setProgress(null);
      setRouteFailed(true);
    }
    if (malfunctionResult.status === "fulfilled") {
      setMalfunctions(malfunctionResult.value.stations.flatMap((station) => station.reports));
    } else setMalfunctions(null);
    if (sessionsResult.status === "fulfilled") {
      setSessions(sessionsResult.value.sessions);
      setSessionsFailed(false);
    } else {
      setSessions(null);
      setSessionsFailed(true);
    }
    setFetchedAt(new Date());
    setLoading(false);
    setRefreshing(false);
  }, [sessionsSince]);

  /** A refetch keeps the old rows and shows "מרענן…". */
  const refresh = useCallback(() => {
    if (hasData.current) setRefreshing(true);
    else setLoading(true);
    void load();
  }, [load]);

  useEffect(() => {
    if (!enabled) return;
    void Promise.resolve().then(load);
    const timer = window.setInterval(() => {
      if (!document.hidden) refresh();
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [enabled, load, refresh]);

  const rows = useMemo(
    () => (jobs ? buildFloorRows({ jobs, progress, scheduledIds, malfunctions, sessions }) : []),
    [jobs, progress, scheduledIds, malfunctions, sessions],
  );

  return {
    rows,
    loading: loading && !jobs,
    refreshing,
    error,
    routeFailed,
    sessionsFailed,
    sessionsCapped: (sessions?.length ?? 0) >= SESSION_LIMIT,
    fetchedAt,
    reload: refresh,
  };
}
