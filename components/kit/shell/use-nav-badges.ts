"use client";

import { useEffect, useState } from "react";
import type { BadgeSource } from "@/lib/nav/app-nav";
import { getJsonShared } from "@/lib/client-cache/fetch-json";
import { BINA_FRESHNESS_URL } from "./freshness-chip";
import { cacheOwner, clientCacheVersion, onClientCacheClear } from "@/lib/client-cache/store";
import type { PortalRole } from "@/lib/auth/portal-policy";
import { complaintCategoryLabels, isComplaintCategory } from "@/lib/complaints/rules";
import { decorate, type AttendanceRow } from "@/app/admin/hr/attendance/_components/attendance-model";

/**
 * Nav badges (admin spec §5.1): fetched once per minute (GETs only, R14) from the same endpoints as the pages.
 * Built-in sources: lateJobs · openReports (+ malfunction flag) · serviceOverdue · newComplaints · syncLate ·
 * todayExceptions (= late jobs + new complaints). A package can add a source without editing the kit:
 * `registerNavBadgeSource("toRelease", (signal) => …)` from a module the shell imports (ask the integrator) or
 * from its page (the badge then appears once that page was opened in the session).
 */

export type NavBadges = Partial<Record<BadgeSource, number>> & {
  malfunctionOpen?: boolean;
  /** BINA is 6h+ behind (red); 2–6h late is amber, the same tones as the top-bar chip and the sync page. */
  syncSevere?: boolean;
};
type Loader = (signal: AbortSignal) => Promise<number | null>;

const extraSources = new Map<BadgeSource, Loader>();
const listeners = new Set<() => void>();

export function registerNavBadgeSource(source: BadgeSource, loader: Loader) {
  extraSources.set(source, loader);
  listeners.forEach((listener) => listener());
}

// Shared GETs (lib/client-cache): the page asking for the same URL (reports, sync status, attendance, complaints)
// makes one request with the badges; an answer up to 30 s old is reused when the shell remounts between areas.
const getJson = async <T,>(url: string, signal: AbortSignal): Promise<T | null> => {
  try {
    return await getJsonShared<T>(url, { signal, maxAgeMs: 30_000 });
  } catch {
    return null;
  }
};

const israelToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

type JobsPayload = { jobs?: Array<{ isCompleted?: boolean; job?: { job_number?: string | null; customer_name?: string | null; due_date?: string | null } }> };
type ReportsPayload = { counts?: { malfunction?: number; total?: number } };
type MaintenancePayload = { stations?: Array<{ services?: Array<{ maintenance_status?: string }> }> };
type ComplaintsPayload = { complaints?: Array<{ id?: string; category?: string | null; created_at?: string | null }> };
type AttendancePayload = { range?: { from?: string; to?: string } | null; rows?: AttendanceRow[] };
type SyncPayload = { summary?: { latest?: string | null } };

/* ---------- Computed alerts (admin spec §5.1 / §5.23) ----------
 * The same GETs that feed the badges also produce the computed actionable rows the bell and /alerts share:
 * one row per late job, one per new complaint, and one line for attendance days to check. No extra requests. */

export type ComputedAlert = {
  id: string;
  area: "production" | "people";
  title: string;
  message: string | null;
  href: string;
  /** When the condition started (due date, complaint received, latest flagged day). */
  createdAt: string | null;
  tone: "late" | "due";
};

let computedAlerts: ComputedAlert[] | null = null;
const alertListeners = new Set<() => void>();
const setComputedAlerts = (next: ComputedAlert[]) => {
  computedAlerts = next;
  alertListeners.forEach((listener) => listener());
};
export const subscribeComputedAlerts = (listener: () => void) => {
  alertListeners.add(listener);
  return () => {
    alertListeners.delete(listener);
  };
};
/** null until the first admin load finished. */
export const getComputedAlerts = () => computedAlerts;

const addDays = (day: string, days: number) => {
  const at = new Date(`${day}T12:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};
/** Sunday of the Israel week that holds `day`: the week the attendance board opens on (?week=). */
const sundayOf = (day: string) => addDays(day, -new Date(`${day}T12:00:00Z`).getUTCDay());

const dayDiff = (from: string, to: string) =>
  Math.round((Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 1, +to.slice(8, 10)) - Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10))) / 86_400_000);

async function loadAdmin(signal: AbortSignal, hr: boolean): Promise<NavBadges> {
  const today = israelToday();
  const week = sundayOf(today);
  const [jobs, reports, maintenance, complaints, attendance, sync] = await Promise.all([
    getJson<JobsPayload>("/api/admin/jobs?status=active&archived=false", signal),
    getJson<ReportsPayload>("/api/admin/reports?countsOnly=true", signal),
    getJson<MaintenancePayload>("/api/admin/maintenance", signal),
    hr ? getJson<ComplaintsPayload>("/api/admin/hr/complaints?status=new", signal) : Promise.resolve(null),
    hr ? getJson<AttendancePayload>(`/api/admin/hr/attendance?from=${week}&to=${today}`, signal) : Promise.resolve(null),
    getJson<SyncPayload>(BINA_FRESHNESS_URL, signal),
  ]);
  const lateRows = jobs?.jobs ? jobs.jobs.filter((row) => !row.isCompleted && row.job?.due_date && row.job.due_date.slice(0, 10) < today) : null;
  const lateJobs = lateRows ? lateRows.length : undefined;
  // Worker-days to check this week, counted exactly as the attendance board's "לבדיקה" filter (and the היום board)
  // count them, so the badge, the bell, /alerts and the list the link opens all show one number.
  const flaggedDays = attendance?.rows
    ? decorate(attendance.rows, today).filter((row) => row.exception?.flagged && row.work_date >= week && row.work_date <= today)
    : null;
  if (!signal.aborted) {
    const alerts: ComputedAlert[] = [];
    for (const row of lateRows ?? []) {
      const number = row.job?.job_number ?? "";
      const dueDate = row.job!.due_date!.slice(0, 10);
      const days = dayDiff(dueDate, today);
      alerts.push({
        id: `late-job:${number}`,
        area: "production",
        title: `${number} באיחור ${days} ימ׳`,
        message: row.job?.customer_name ?? null,
        href: number ? `/admin/jobs?job=${encodeURIComponent(number)}` : "/admin/jobs",
        createdAt: dueDate,
        tone: "late",
      });
    }
    for (const complaint of complaints?.complaints ?? []) {
      if (!complaint.id) continue;
      const category = complaint.category && isComplaintCategory(complaint.category) ? complaintCategoryLabels[complaint.category] : null;
      alerts.push({
        id: `complaint:${complaint.id}`,
        area: "people",
        title: category ? `פניה חדשה · ${category}` : "פניה חדשה",
        message: null,
        href: `/admin/hr/complaints/${encodeURIComponent(complaint.id)}`,
        createdAt: complaint.created_at ?? null,
        tone: "due",
      });
    }
    if (flaggedDays?.length) {
      const latest = flaggedDays.map((row) => row.work_date ?? "").sort().at(-1) || null;
      alerts.push({
        id: "attendance:flagged",
        area: "people",
        title: `${flaggedDays.length} ${flaggedDays.length === 1 ? "יום עבודה" : "ימי עבודה"} לבדיקה בנוכחות`,
        message: null,
        href: `/admin/hr/attendance?status=flagged&week=${week}`,
        createdAt: latest,
        tone: "due",
      });
    }
    setComputedAlerts(alerts);
  }
  const serviceOverdue = maintenance?.stations
    ? maintenance.stations.reduce((sum, station) => sum + (station.services ?? []).filter((service) => service.maintenance_status === "overdue").length, 0)
    : undefined;
  const newComplaints = complaints?.complaints ? complaints.complaints.length : undefined;
  const latest = sync?.summary?.latest ? Date.parse(sync.summary.latest) : null;
  const syncAge = latest && Number.isFinite(latest) ? Date.now() - latest : null;
  const syncLate = syncAge !== null && syncAge > 2 * 3_600_000 ? 1 : 0;
  return {
    lateJobs,
    openReports: reports?.counts?.total,
    malfunctionOpen: Boolean(reports?.counts?.malfunction),
    serviceOverdue,
    newComplaints,
    attendanceToCheck: flaggedDays ? flaggedDays.length : undefined,
    syncLate: sync ? syncLate : undefined,
    syncSevere: syncAge !== null && syncAge >= 6 * 3_600_000,
    todayExceptions: lateJobs === undefined && newComplaints === undefined ? undefined : (lateJobs ?? 0) + (newComplaints ?? 0),
  };
}

const POLL_MS = 60_000;

/**
 * `sources` = the badge sources of the nav items this role sees. A registered source outside it is never loaded,
 * so a role never fetches an endpoint it may not read (e.g. purchasing and the sales unassigned-clients count).
 */
/** The last badges per role (module scope): the shell remounts between /admin and /purchasing; numbers stay up. */
const lastBadges = new Map<string, NavBadges>();
onClientCacheClear(() => {
  lastBadges.clear();
  computedAlerts = null;
  alertListeners.forEach((listener) => listener());
});

export function useNavBadges(role: PortalRole | null | undefined, options: { hr?: boolean; enabled?: boolean; sources?: readonly BadgeSource[] } = {}): NavBadges {
  const memoryKey = `${cacheOwner() ?? ""}|${clientCacheVersion()}|${role ?? ""}|${options.hr ? 1 : 0}|${options.sources ? [...options.sources].sort().join(",") : ""}`;
  const [snapshot, setBadges] = useState<{ key: string; badges: NavBadges }>(() => ({ key: memoryKey, badges: lastBadges.get(memoryKey) ?? {} }));
  const [version, setVersion] = useState(0);
  const enabled = options.enabled !== false && Boolean(role) && role !== "sales";
  const hr = Boolean(options.hr);
  const sourcesKey = options.sources ? [...options.sources].sort().join(",") : null;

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
      const allowed = sourcesKey === null ? null : new Set(sourcesKey.split(","));
      const extras = await Promise.all(Array.from(extraSources.entries()).filter(([source]) => !allowed || allowed.has(source)).map(async ([source, loader]) => {
        try {
          return [source, await loader(signal)] as const;
        } catch {
          return [source, null] as const;
        }
      }));
      if (signal.aborted) return;
      const next: NavBadges = { ...base };
      for (const [source, value] of extras) if (typeof value === "number") next[source] = value;
      lastBadges.set(memoryKey, next);
      setBadges({ key: memoryKey, badges: next });
    };
    void run();
    const timer = setInterval(() => { if (!document.hidden) void run(); }, POLL_MS);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [enabled, role, hr, version, sourcesKey, memoryKey]);

  return snapshot.key === memoryKey ? snapshot.badges : lastBadges.get(memoryKey) ?? {};
}
