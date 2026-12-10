/**
 * Floor board data (admin spec §5.4, §6.2): pure functions, no React, no fetch, so the urgency sort, the figures
 * and the filters are unit-tested (tests/unit/admin-floor-board.test.ts).
 *
 * Sources (all existing endpoints, read-only):
 *  - /api/admin/jobs?status=all            → JobWithStats (good/scrap from the terminal station, planned, done)
 *  - /api/admin/dashboard/overview          → open jobs with items, route steps, WIP per step, active sessions
 *  - /api/admin/reports?type=malfunction   → open malfunctions (session.job_id + station_id)
 *  - /api/admin/dashboard/recent-sessions  → ended shifts (gross / net / setup per job, "closed at")
 */

import type { RouteStep } from "@/components/kit/data/route-track";
import { daysFromToday, relative } from "@/lib/format/display";
import { filterHebrew } from "@/lib/search/hebrew";
import type { JobWithStats } from "@/lib/data/jobs";
import type { LiveJobProgress, ReportWithDetails } from "@/lib/types";
import type { CompletedSession } from "@/lib/data/admin-dashboard";

/* ---------- Types ---------- */

export type FloorStatus = "open" | "done";
export type FloorFigure = "late" | "today" | "week" | "noShift" | "missingSetup";

export type FloorStep = RouteStep & {
  stationId: string;
  good: number;
  scrap: number;
  planned: number;
  active: boolean;
  lastReportAt: string | null;
};

export type FloorItem = { id: string; name: string; planned: number; good: number; scrap: number; steps: FloorStep[] };

export type FloorRow = {
  /** The source record (drawer: release controls, edit dialogs). */
  entry: JobWithStats;
  id: string;
  number: string;
  customer: string | null;
  product: string | null;
  due: string | null;
  /** Israel calendar days to the due date (negative = late); null without a date. */
  dueDays: number | null;
  done: boolean;
  planned: number | null;
  good: number;
  scrap: number;
  itemCount: number;
  missingSetup: boolean;
  /** Release date not reached: workers do not see the job yet. */
  scheduledFor: string | null;
  binaDateChanged: boolean;
  /** "loaded" · "missing" (not on the floor feed, e.g. done) · "failed" (the route feed failed). */
  routeState: "loaded" | "missing" | "failed";
  items: FloorItem[];
  /** The route shown in the row (first unfinished product). */
  route: FloorStep[];
  currentStation: { id: string; name: string } | null;
  stationIds: string[];
  activeSessions: number | null;
  lastReportAt: string | null;
  openMalfunctions: number | null;
  isTest: boolean;
  /* Done view (from ended shifts in the loaded window). */
  grossMinutes: number | null;
  netMinutes: number | null;
  setupMinutes: number | null;
  closedAt: string | null;
  lastSessionId: string | null;
};

export type FloorSources = {
  jobs: JobWithStats[];
  /** null = the overview call failed (route cells read "—" with a tooltip, never "0/0"). */
  progress: LiveJobProgress[] | null;
  scheduledIds?: Set<string>;
  /** null = not loaded / failed. */
  malfunctions: ReportWithDetails[] | null;
  /** null = not loaded / failed. */
  sessions: CompletedSession[] | null;
  now?: Date;
};

/* ---------- Building rows ---------- */

const maxIso = (a: string | null, b: string | null | undefined) => (!b ? a : !a || b > a ? b : a);

function buildItems(progress: LiveJobProgress, malfunctionStations: Set<string>): FloorItem[] {
  return progress.jobItems.map((assignment) => {
    const item = assignment.jobItem;
    const planned = assignment.plannedQuantity ?? item.planned_quantity ?? 0;
    const updatedByStep = new Map<string, string | null>();
    for (const balance of item.wip_balances ?? []) updatedByStep.set(balance.job_item_step_id, balance.updated_at ?? null);
    const raw = assignment.wipDistribution.map((step) => {
      const finished = planned > 0 && step.goodReported + step.scrapReported >= planned;
      return { step, finished };
    });
    // Current = the station working now; else the first unfinished station after any reported work.
    const activeIndex = raw.findIndex(({ step, finished }) => step.hasActiveSession && !finished);
    const firstOpen = raw.findIndex(({ finished }) => !finished);
    const started = raw.some(({ step }) => step.goodReported + step.scrapReported > 0);
    const currentIndex = activeIndex >= 0 ? activeIndex : started ? firstOpen : -1;
    const steps: FloorStep[] = raw.map(({ step, finished }, index) => {
      const lastReportAt = updatedByStep.get(step.jobItemStepId) ?? null;
      const reported = step.goodReported + step.scrapReported > 0;
      return {
        stationId: step.stationId,
        name: step.stationName,
        state: finished ? "done" : index === currentIndex ? "current" : "pending",
        malfunction: malfunctionStations.has(step.stationId),
        lastReport: reported && lastReportAt ? `דיווח אחרון ${relative(lastReportAt)}` : null,
        good: step.goodReported,
        scrap: step.scrapReported,
        planned,
        active: step.hasActiveSession,
        lastReportAt: reported ? lastReportAt : null,
      };
    });
    return { id: item.id, name: item.name || item.pipeline_preset?.name || "מוצר", planned, good: assignment.completedGood, scrap: assignment.completedScrap, steps };
  });
}

export function buildFloorRows({ jobs, progress, scheduledIds, malfunctions, sessions, now = new Date() }: FloorSources): FloorRow[] {
  const progressById = new Map((progress ?? []).map((entry) => [entry.job.id, entry]));
  const malfunctionsByJob = new Map<string, ReportWithDetails[]>();
  for (const report of malfunctions ?? []) {
    const jobId = report.session?.job_id;
    if (!jobId) continue;
    const list = malfunctionsByJob.get(jobId) ?? [];
    list.push(report);
    malfunctionsByJob.set(jobId, list);
  }
  const sessionsByJob = new Map<string, CompletedSession[]>();
  for (const session of sessions ?? []) {
    if (!session.jobId) continue;
    const list = sessionsByJob.get(session.jobId) ?? [];
    list.push(session);
    sessionsByJob.set(session.jobId, list);
  }

  return jobs.map((entry) => {
    const job = entry.job;
    const live = progressById.get(job.id);
    const jobMalfunctions = malfunctionsByJob.get(job.id) ?? [];
    const malfunctionStations = new Set(jobMalfunctions.map((report) => report.station_id).filter((id): id is string => Boolean(id)));
    const items = live ? buildItems(live, malfunctionStations) : [];
    const routeItem = items.find((item) => item.planned <= 0 || item.good + item.scrap < item.planned) ?? items[items.length - 1];
    const route = routeItem?.steps ?? [];
    const current = route.find((step) => step.state === "current") ?? null;
    const lastReportAt = items.reduce<string | null>((latest, item) => item.steps.reduce((acc, step) => maxIso(acc, step.lastReportAt), latest), null);
    const jobSessions = sessionsByJob.get(job.id) ?? [];
    const sum = (pick: (session: CompletedSession) => number) => jobSessions.reduce((total, session) => total + (pick(session) || 0), 0);
    const latestSession = jobSessions.reduce<CompletedSession | null>((latest, session) => (!latest || session.endedAt > latest.endedAt ? session : latest), null);
    const routeState: FloorRow["routeState"] = live ? "loaded" : progress === null && !entry.isCompleted ? "failed" : "missing";
    const scheduled = Boolean(scheduledIds?.has(job.id));
    return {
      entry,
      id: job.id,
      number: job.job_number,
      customer: job.customer_name ?? null,
      product: job.description || items.map((item) => item.name).join(" · ") || null,
      due: job.due_date ?? null,
      dueDays: job.due_date ? daysFromToday(job.due_date.slice(0, 10), now) : null,
      done: entry.isCompleted,
      planned: entry.plannedQuantity,
      good: entry.totalGood,
      scrap: entry.totalScrap,
      itemCount: entry.jobItemCount,
      missingSetup: entry.jobItemCount === 0,
      scheduledFor: scheduled ? entry.releaseAt ?? job.release_at ?? null : null,
      binaDateChanged: Boolean(entry.binaDateChange),
      routeState,
      items,
      route,
      currentStation: current ? { id: current.stationId, name: current.name } : null,
      stationIds: Array.from(new Set(items.flatMap((item) => item.steps.map((step) => step.stationId)))),
      activeSessions: live ? live.activeSessionCount : progress === null ? null : 0,
      lastReportAt,
      openMalfunctions: malfunctions === null ? null : jobMalfunctions.length,
      isTest: Boolean(live?.job.is_test ?? job.is_test),
      grossMinutes: sessions === null || !jobSessions.length ? null : Math.round(sum((s) => s.durationSeconds) / 60),
      netMinutes: sessions === null || !jobSessions.length ? null : Math.round(sum((s) => s.productionTimeSeconds) / 60),
      setupMinutes: sessions === null || !jobSessions.length ? null : Math.round(sum((s) => s.setupTimeSeconds) / 60),
      closedAt: latestSession?.endedAt ?? null,
      lastSessionId: latestSession?.id ?? null,
    };
  });
}

/**
 * The station and position the row shows (same rule as RouteTrack): the current station, else the next one after
 * the finished steps ("דפוס דיגיטלי 0/3" before anything is reported). Export and phone rows use it too.
 */
export function routeDisplay(route: Pick<FloorStep, "name" | "state">[]): { station: string | null; position: string | null } {
  if (!route.length) return { station: null, position: null };
  const currentIndex = route.findIndex((step) => step.state === "current");
  const doneCount = route.filter((step) => step.state === "done").length;
  const position = currentIndex >= 0 ? currentIndex + 1 : doneCount;
  const current = route[currentIndex] ?? (doneCount === route.length ? null : route[doneCount]);
  return { station: current ? current.name : "הושלם", position: `${position}/${route.length}` };
}

/* ---------- Urgency sort (late desc → today → due asc → no date) ---------- */

export function urgencyRank(row: Pick<FloorRow, "dueDays">): [number, number] {
  if (row.dueDays === null) return [3, 0];
  if (row.dueDays < 0) return [0, row.dueDays]; // more days late first
  if (row.dueDays === 0) return [1, 0];
  return [2, row.dueDays];
}

export function compareUrgency(a: FloorRow, b: FloorRow) {
  const [ga, va] = urgencyRank(a);
  const [gb, vb] = urgencyRank(b);
  if (ga !== gb) return ga - gb;
  if (va !== vb) return va - vb;
  return a.number.localeCompare(b.number, "he", { numeric: true });
}

export type FloorSortKey = "urgency" | "number" | "customer" | "due" | "good" | "lastReport" | "closedAt" | "gross" | "net";
export type FloorSort = { key: FloorSortKey; dir: "asc" | "desc" };

export function sortFloorRows(rows: FloorRow[], sort: FloorSort): FloorRow[] {
  const sorted = [...rows];
  if (sort.key === "urgency") return sorted.sort(compareUrgency);
  const factor = sort.dir === "asc" ? 1 : -1;
  const value = (row: FloorRow): number | string | null => {
    switch (sort.key) {
      case "number": return Number(row.number) || row.number;
      case "customer": return row.customer;
      case "due": return row.due;
      case "good": return row.planned ? row.good / row.planned : null;
      case "lastReport": return row.lastReportAt;
      case "closedAt": return row.closedAt;
      case "gross": return row.grossMinutes;
      case "net": return row.netMinutes;
      default: return null;
    }
  };
  return sorted.sort((a, b) => {
    const va = value(a);
    const vb = value(b);
    if (va === null && vb === null) return compareUrgency(a, b);
    if (va === null) return 1; // unknowns last in both directions
    if (vb === null) return -1;
    if (typeof va === "number" && typeof vb === "number") return (va - vb) * factor;
    return String(va).localeCompare(String(vb), "he", { numeric: true }) * factor;
  });
}

/* ---------- Figures (every figure is a filter) ---------- */

/** Days from today to Saturday, Israel calendar (Sunday = 6). */
export function daysToWeekEnd(now: Date = new Date()) {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Jerusalem", weekday: "short" }).format(now);
  const index = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(name);
  return index < 0 ? 6 : 6 - index;
}

export function matchesFigure(row: FloorRow, figure: FloorFigure, now: Date = new Date()) {
  switch (figure) {
    case "late": return row.dueDays !== null && row.dueDays < 0;
    case "today": return row.dueDays === 0;
    case "week": return row.dueDays !== null && row.dueDays >= 0 && row.dueDays <= daysToWeekEnd(now);
    case "noShift": return !row.scheduledFor && row.activeSessions === 0;
    case "missingSetup": return row.missingSetup;
    default: return true;
  }
}

export const FIGURE_KEYS: FloorFigure[] = ["late", "today", "week", "noShift", "missingSetup"];

export const FIGURE_LABELS: Record<FloorFigure | "done", string> = {
  late: "באיחור",
  today: "להיום",
  week: "השבוע",
  noShift: "ללא משמרת",
  missingSetup: "חסרה הגדרה",
  done: "הושלמו (30 יום)",
};

export const FIGURE_TITLES: Record<FloorFigure, string> = {
  late: "עבודות פתוחות שמועד האספקה שלהן עבר",
  today: "עבודות פתוחות שמועד האספקה שלהן היום",
  week: "עבודות פתוחות עם מועד אספקה עד סוף השבוע (שבת)",
  noShift: "עבודות משוחררות שאין עליהן משמרת פעילה כרגע",
  missingSetup: "עבודות בלי מוצר ומסלול תחנות: העובדים לא יכולים לדווח עליהן",
};

export const isFloorFigure = (value: unknown): value is FloorFigure => typeof value === "string" && (FIGURE_KEYS as string[]).includes(value);

/** Open rows only. `noShift` is null while the floor feed is unavailable. */
export function floorCounts(openRows: FloorRow[], now: Date = new Date()) {
  const counts = {} as Record<FloorFigure, number | null>;
  for (const key of FIGURE_KEYS) counts[key] = openRows.filter((row) => matchesFigure(row, key, now)).length;
  if (openRows.some((row) => row.activeSessions === null)) counts.noShift = null;
  return counts;
}

/** Open jobs whose current station has not reported for more than a day (the nudge's "תקועות"). */
export function stuckCount(openRows: FloorRow[], now: Date = new Date()) {
  const dayAgo = now.getTime() - 86_400_000;
  return openRows.filter((row) => {
    if (!row.currentStation || !row.lastReportAt) return false;
    const at = Date.parse(row.lastReportAt);
    return Number.isFinite(at) && at < dayAgo;
  }).length;
}

/* ---------- Filters (all in the URL, R13) ---------- */

export type FloorFilters = {
  status: FloorStatus;
  figure: FloorFigure | null;
  q: string;
  customer: string | null;
  station: string | null;
  tests: boolean;
  /** Done view: closed within [from, to] (Israel days, inclusive). */
  from?: string | null;
  to?: string | null;
};

const israelDay = (iso: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));

export function filterFloorRows(rows: FloorRow[], filters: FloorFilters, now: Date = new Date()): FloorRow[] {
  let out = rows.filter((row) => (filters.status === "done" ? row.done : !row.done));
  if (!filters.tests) out = out.filter((row) => !row.isTest);
  if (filters.status === "open" && filters.figure) out = out.filter((row) => matchesFigure(row, filters.figure as FloorFigure, now));
  if (filters.status === "done" && (filters.from || filters.to)) {
    out = out.filter((row) => {
      if (!row.closedAt) return false;
      const day = israelDay(row.closedAt);
      return (!filters.from || day >= filters.from) && (!filters.to || day <= filters.to);
    });
  }
  if (filters.customer) out = out.filter((row) => row.customer === filters.customer);
  if (filters.station) out = out.filter((row) => row.stationIds.includes(filters.station as string));
  if (filters.q.trim()) out = filterHebrew(out, filters.q, (row) => [row.number, row.customer, row.product]);
  return out;
}

/** The row for `?job=`: a job id (UUID) or a job number ("91018", from global search and the bell). */
export function findFloorRow(rows: FloorRow[], key: string | null | undefined) {
  if (!key) return null;
  const trimmed = key.trim();
  return rows.find((row) => row.id === trimmed) ?? rows.find((row) => row.number === trimmed) ?? null;
}
