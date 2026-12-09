"use client";

import { useEffect, useState } from "react";
import type { BadgeSource } from "@/lib/nav/app-nav";
import type { PortalRole } from "@/lib/auth/portal-policy";

/**
 * Nav badges (admin spec §5.1): fetched once per minute (GETs only, R14) from the same endpoints as the pages.
 * Built-in sources: lateJobs · openReports (+ malfunction flag) · serviceOverdue · newComplaints · syncLate ·
 * todayExceptions (= late jobs + new complaints). A package can add a source without editing the kit:
 * `registerNavBadgeSource("toRelease", (signal) => …)` from a module the shell imports (ask the integrator) or
 * from its page (the badge then appears once that page was opened in the session).
 */

export type NavBadges = Partial<Record<BadgeSource, number>> & { malfunctionOpen?: boolean };
type Loader = (signal: AbortSignal) => Promise<number | null>;

const extraSources = new Map<BadgeSource, Loader>();
const listeners = new Set<() => void>();

export function registerNavBadgeSource(source: BadgeSource, loader: Loader) {
  extraSources.set(source, loader);
  listeners.forEach((listener) => listener());
}

const getJson = async <T,>(url: string, signal: AbortSignal): Promise<T | null> => {
  try {
    const response = await fetch(url, { credentials: "include", signal, cache: "no-store" });
    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    return null;
  }
};

const israelToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

type JobsPayload = { jobs?: Array<{ isCompleted?: boolean; job?: { due_date?: string | null } }> };
type ReportsPayload = { counts?: { malfunction?: number; total?: number } };
type MaintenancePayload = { stations?: Array<{ services?: Array<{ maintenance_status?: string }> }> };
type ComplaintsPayload = { complaints?: unknown[] };
type SyncPayload = { summary?: { latest?: string | null } };

async function loadAdmin(signal: AbortSignal, hr: boolean): Promise<NavBadges> {
  const [jobs, reports, maintenance, complaints, sync] = await Promise.all([
    getJson<JobsPayload>("/api/admin/jobs?status=active&archived=false", signal),
    getJson<ReportsPayload>("/api/admin/reports?countsOnly=true", signal),
    getJson<MaintenancePayload>("/api/admin/maintenance", signal),
    hr ? getJson<ComplaintsPayload>("/api/admin/hr/complaints?status=new", signal) : Promise.resolve(null),
    getJson<SyncPayload>("/api/admin/bina/sync-status", signal),
  ]);
  const today = israelToday();
  const lateJobs = jobs?.jobs ? jobs.jobs.filter((row) => !row.isCompleted && row.job?.due_date && row.job.due_date.slice(0, 10) < today).length : undefined;
  const serviceOverdue = maintenance?.stations
    ? maintenance.stations.reduce((sum, station) => sum + (station.services ?? []).filter((service) => service.maintenance_status === "overdue").length, 0)
    : undefined;
  const newComplaints = complaints?.complaints ? complaints.complaints.length : undefined;
  const latest = sync?.summary?.latest ? Date.parse(sync.summary.latest) : null;
  const syncLate = latest && Number.isFinite(latest) && Date.now() - latest > 2 * 3_600_000 ? 1 : 0;
  return {
    lateJobs,
    openReports: reports?.counts?.total,
    malfunctionOpen: Boolean(reports?.counts?.malfunction),
    serviceOverdue,
    newComplaints,
    syncLate: sync ? syncLate : undefined,
    todayExceptions: lateJobs === undefined && newComplaints === undefined ? undefined : (lateJobs ?? 0) + (newComplaints ?? 0),
  };
}

const POLL_MS = 60_000;

export function useNavBadges(role: PortalRole | null | undefined, options: { hr?: boolean; enabled?: boolean } = {}): NavBadges {
  const [badges, setBadges] = useState<NavBadges>({});
  const [version, setVersion] = useState(0);
  const enabled = options.enabled !== false && Boolean(role) && role !== "sales";
  const hr = Boolean(options.hr);

  useEffect(() => {
    const listener = () => setVersion((value) => value + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let controller = new AbortController();
    const run = async () => {
      controller.abort();
      controller = new AbortController();
      const signal = controller.signal;
      const base = role === "admin" ? await loadAdmin(signal, hr) : {};
      const extras = await Promise.all(Array.from(extraSources.entries()).map(async ([source, loader]) => {
        try {
          return [source, await loader(signal)] as const;
        } catch {
          return [source, null] as const;
        }
      }));
      if (signal.aborted) return;
      const next: NavBadges = { ...base };
      for (const [source, value] of extras) if (typeof value === "number") next[source] = value;
      setBadges(next);
    };
    void run();
    const timer = setInterval(() => void run(), POLL_MS);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [enabled, role, hr, version]);

  return badges;
}
