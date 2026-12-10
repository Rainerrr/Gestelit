/**
 * היום (admin spec §5.2, §6.1): the sources of the owner board and the pure derivations behind every figure.
 * Each area row loads on its own (a failed source shows "—" in its row only). GET only, existing endpoints only.
 * The derivations are pure so the figure counts and the lists they link to agree, and so they are unit-tested.
 */

import type { LiveJobProgress } from "@/lib/types";
import type { RouteStep } from "@/components/kit/data/route-track";
import { buildOverview, israelDate } from "@/lib/manufacturing/overview";
import { decorate, type AttendanceRow } from "@/app/admin/hr/attendance/_components/attendance-model";
import { getJson } from "./use-source";

/* ---------- Dates (Asia/Jerusalem business days) ---------- */

export const addIsraelDays = (day: string, days: number) => {
  const at = new Date(`${day}T12:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};

/** Sunday of the Israel week that holds `day` (the week the attendance board opens on). */
export const sundayOf = (day: string) => addIsraelDays(day, -new Date(`${day}T12:00:00Z`).getUTCDay());

/** Israel calendar day of an ISO timestamp (or a YYYY-MM-DD date). */
export const israelDayOf = (value: string | null | undefined) => {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : israelDate(at);
};

/* ---------- 14-day sparks (§6.1 "spark 64") ---------- */

export const SPARK_DAYS = 14;

/** The 14 Israel days ending today, oldest first (time runs left → right). */
export const sparkDays = (today: string) => Array.from({ length: SPARK_DAYS }, (_, index) => addIsraelDays(today, index - (SPARK_DAYS - 1)));

/**
 * Per-day counts over the 14 days. Days before `knownFrom` are gaps (null), not 0: a capped source (the newest N
 * rows) only knows the days it reached.
 */
export function dailyCounts(days: (string | null | undefined)[], today: string, knownFrom?: string | null): Array<number | null> {
  const window = sparkDays(today);
  const counts = new Map(window.map((day) => [day, 0]));
  for (const day of days) if (day && counts.has(day)) counts.set(day, (counts.get(day) ?? 0) + 1);
  return window.map((day) => (knownFrom && day < knownFrom ? null : counts.get(day) ?? 0));
}

/* ---------- Production (overview + work queue) ---------- */

export type OverviewPayload = { jobs: LiveJobProgress[]; fetchedAt: string };
export type QueueRow = ReturnType<typeof buildOverview>["rows"][number];

export type ProductionFigures = {
  rows: QueueRow[];
  late: number;
  dueToday: number;
  needsSetup: number;
  /** Open jobs with no active shift ("בלי משמרת"). */
  noShift: number;
  /** Shifts open right now, across jobs. */
  activeShifts: number;
  /** The most-late job, for the board's exception sentence. */
  topLate: QueueRow | null;
  fetchedAt: string;
};

/**
 * The same urgency order as עבודות (floor board `compareUrgency`): late first, most days late first; then due
 * today; then by delivery date; jobs without a date last; ties by PKA number.
 */
export function compareQueueUrgency(a: QueueRow, b: QueueRow) {
  const rank = (row: QueueRow) => (!row.job.due_date ? 3 : row.overdue ? 0 : row.dueToday ? 1 : 2);
  return (
    rank(a) - rank(b) ||
    (a.job.due_date ?? "").slice(0, 10).localeCompare((b.job.due_date ?? "").slice(0, 10)) ||
    a.job.job_number.localeCompare(b.job.job_number, "he", { numeric: true })
  );
}

export function productionFigures(payload: OverviewPayload, today: string): ProductionFigures {
  const overview = buildOverview(payload.jobs ?? [], today, false);
  const rows = [...overview.rows].sort(compareQueueUrgency);
  const topLate = rows.find((row) => row.overdue) ?? null;
  return {
    rows,
    late: overview.overdue,
    dueToday: overview.dueToday,
    needsSetup: overview.needsSetup,
    noShift: overview.waiting,
    activeShifts: overview.rows.reduce((sum, row) => sum + (row.activeSessionCount ?? 0), 0),
    topLate,
    fetchedAt: payload.fetchedAt,
  };
}

/**
 * The job's route as RouteTrack steps. A multi-item job shows its least advanced item (the one that holds the job
 * back). A step is done when its reported good + scrap reach the item's planned quantity; the first step that is
 * not done is current; the rest are pending.
 */
export function routeSteps(row: Pick<QueueRow, "jobItems">): RouteStep[] {
  const items = row.jobItems.filter((item) => item.wipDistribution.length > 0);
  if (!items.length) return [];
  const stepsFor = (item: (typeof items)[number]) => {
    const ordered = [...item.wipDistribution].sort((a, b) => a.position - b.position);
    const planned = item.plannedQuantity;
    const done = ordered.map((step) => planned > 0 && step.goodReported + step.scrapReported >= planned);
    const firstOpen = done.indexOf(false);
    return ordered.map<RouteStep>((step, index) => ({
      name: step.stationName,
      state: done[index] ? "done" : index === firstOpen ? "current" : "pending",
      lastReport: step.hasActiveSession ? "במשמרת עכשיו" : step.goodReported + step.scrapReported > 0 ? `דווחו ${step.goodReported + step.scrapReported}` : null,
    }));
  };
  const candidates = items.map(stepsFor);
  const progress = (steps: RouteStep[]) => steps.filter((step) => step.state === "done").length / steps.length;
  return candidates.reduce((least, steps) => (progress(steps) < progress(least) ? steps : least));
}

/** Name of the station a job is at ("כריכה"), for "91018 באיחור 5 ימ׳ · כריכה". */
export const currentStation = (row: Pick<QueueRow, "jobItems">) => routeSteps(row).find((step) => step.state === "current")?.name ?? null;

/** Israel days between a YYYY-MM-DD due date and today (positive = late). */
export const daysLate = (due: string | null | undefined, today: string) => {
  if (!due) return 0;
  const ms = Date.parse(`${today}T00:00:00Z`) - Date.parse(`${due.slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(ms) ? Math.round(ms / 86_400_000) : 0;
};

export async function loadProduction(signal: AbortSignal) {
  return getJson<OverviewPayload>("/api/admin/dashboard/overview", signal);
}

/* ---------- Release (BINA work orders not yet released) ---------- */

export type IncomingOrder = { bina_id: string; work_order_id: number | string | null; customer_name: string | null; title: string | null; received_at: string | null };
export type IncomingPayload = { rows: IncomingOrder[]; count: number | null };

export async function loadIncoming(signal: AbortSignal) {
  return getJson<IncomingPayload>("/api/admin/bina/work-orders?incoming=true&limit=50", signal);
}

/** BINA work orders received since yesterday (Israel days) among the waiting-to-release list. */
export const newSinceYesterday = (rows: IncomingOrder[], today: string) => {
  const yesterday = addIsraelDays(today, -1);
  return rows.filter((row) => {
    const day = israelDayOf(row.received_at);
    return day !== null && day >= yesterday;
  });
};

/* ---------- Floor reports ---------- */

export type ReportCounts = { counts?: { malfunction?: number; general?: number; scrap?: number; total?: number } };

export async function loadReportCounts(signal: AbortSignal) {
  return getJson<ReportCounts>("/api/admin/reports?countsOnly=true", signal);
}

/* ---------- Floor adoption ---------- */

type RecentSessions = { sessions?: Array<{ endedAt?: string | null; startedAt?: string | null; workerId?: string | null }> };
type WorkersPayload = { workers?: Array<{ worker?: { is_active?: boolean; role?: string }; sessionCount?: number }> };

export type FloorAdoption = {
  /** Latest ended shift (ISO), null when none in 90 days. */
  lastShift: string | null;
  /** Active workers with at least one shift ever / active workers. */
  reporting: number | null;
  workers: number | null;
  /** 14-day sparks: finished shifts per day (ייצור) and workers who reported per day (רצפה); null when unknown. */
  shiftsPerDay?: Array<number | null> | null;
  workersPerDay?: Array<number | null> | null;
};

/** Finished shifts of the last 14 days for the sparks (the endpoint filters on ended_at). */
const SPARK_SESSIONS_LIMIT = 2000;

export async function loadFloor(signal: AbortSignal, today: string = israelDate()): Promise<FloorAdoption> {
  const since = `${sparkDays(today)[0]}T00:00:00Z`;
  const [sessions, workers, recent] = await Promise.all([
    getJson<RecentSessions>("/api/admin/dashboard/recent-sessions?limit=1", signal),
    getJson<WorkersPayload>("/api/admin/workers", signal).catch(() => null),
    getJson<RecentSessions>(`/api/admin/dashboard/recent-sessions?since=${encodeURIComponent(since)}&limit=${SPARK_SESSIONS_LIMIT}`, signal).catch(() => null),
  ]);
  return { ...floorAdoption(sessions, workers), ...floorSparks(recent, today) };
}

/** Shifts and distinct workers per Israel day (by shift start). A capped list leaves its older days as gaps. */
export function floorSparks(recent: RecentSessions | null, today: string): Pick<FloorAdoption, "shiftsPerDay" | "workersPerDay"> {
  const sessions = recent?.sessions;
  if (!sessions) return { shiftsPerDay: null, workersPerDay: null };
  const days = sessions.map((session) => israelDayOf(session.startedAt ?? session.endedAt ?? null));
  const knownFrom = sessions.length >= SPARK_SESSIONS_LIMIT ? days.reduce<string | null>((min, day) => (day && (!min || day < min) ? day : min), null) : null;
  const workerDays = new Set(sessions.map((session, index) => (session.workerId && days[index] ? `${days[index]}|${session.workerId}` : null)).filter(Boolean) as string[]);
  return {
    shiftsPerDay: dailyCounts(days, today, knownFrom),
    workersPerDay: dailyCounts([...workerDays].map((key) => key.split("|")[0]), today, knownFrom),
  };
}

export function floorAdoption(sessions: RecentSessions, workers: WorkersPayload | null): FloorAdoption {
  const last = sessions.sessions?.[0];
  const floorWorkers = workers?.workers?.filter((row) => row.worker?.is_active !== false && row.worker?.role !== "admin") ?? null;
  return {
    lastShift: last?.endedAt ?? last?.startedAt ?? null,
    reporting: floorWorkers ? floorWorkers.filter((row) => (row.sessionCount ?? 0) > 0).length : null,
    workers: floorWorkers ? floorWorkers.length : null,
  };
}

/* ---------- Sales (team summary + team quotes; managers only, a 403 shows "—") ---------- */

export type SalesFigures = {
  overdueFollowUps: number | null;
  reportsToday: number | null;
  staleQuotes: number | null;
  topStale: { customer: string; days: number } | null;
  /** Reports logged per day over 14 days (spark); null when unknown. */
  reportsPerDay?: Array<number | null> | null;
};

type TeamSummaryLite = { totals?: { activities?: number; overdue_follow_ups?: number } };
type TeamQuotesLite = { stale?: Array<{ customer_name?: string | null; days_waiting?: number }> };

type TeamActivitiesLite = { rows?: Array<{ event_at?: string | null }>; count?: number | null };

/** The team feed caps a page at 200 rows; older days of a full page are gaps. */
const SALES_SPARK_LIMIT = 200;

export async function loadSales(signal: AbortSignal, today: string = israelDate()): Promise<SalesFigures> {
  const from = `${addIsraelDays(sparkDays(today)[0], -1)}T00:00:00Z`;
  const [summary, quotes, feed] = await Promise.all([
    getJson<TeamSummaryLite>("/api/sales/team/summary?period=today", signal),
    getJson<TeamQuotesLite>("/api/sales/quotes/team", signal).catch(() => null),
    getJson<TeamActivitiesLite>(`/api/sales/team/activities?dateFrom=${encodeURIComponent(from)}&limit=${SALES_SPARK_LIMIT}`, signal).catch(() => null),
  ]);
  return { ...salesFigures(summary, quotes), reportsPerDay: salesSpark(feed, today) };
}

export function salesSpark(feed: TeamActivitiesLite | null, today: string): Array<number | null> | null {
  if (!feed?.rows) return null;
  const days = feed.rows.map((row) => israelDayOf(row.event_at ?? null));
  const capped = typeof feed.count === "number" ? feed.count > feed.rows.length : feed.rows.length >= SALES_SPARK_LIMIT;
  const knownFrom = capped ? days.reduce<string | null>((min, day) => (day && (!min || day < min) ? day : min), null) : null;
  return dailyCounts(days, today, knownFrom);
}

export function salesFigures(summary: TeamSummaryLite, quotes: TeamQuotesLite | null): SalesFigures {
  const stale = quotes?.stale ?? null;
  const top = stale ? [...stale].sort((a, b) => (b.days_waiting ?? 0) - (a.days_waiting ?? 0))[0] : undefined;
  return {
    overdueFollowUps: summary.totals?.overdue_follow_ups ?? null,
    reportsToday: summary.totals?.activities ?? null,
    staleQuotes: stale ? stale.length : null,
    topStale: top ? { customer: top.customer_name?.trim() || "לקוח", days: top.days_waiting ?? 0 } : null,
  };
}

/* ---------- Purchasing (procurement data check: supplier invoice lines) ---------- */

type CheckMeasure = { status: string; missing?: number; total?: number };
type ProcurementCheck = { grains?: Array<{ grain: string; rows: number | null; status: string; missing?: Record<string, CheckMeasure> }> };

export type PurchasingFigures = { linesThisWeek: number | null; missingUnit: number | null };

const invoiceGrain = (check: ProcurementCheck | null) => check?.grains?.find((grain) => grain.grain === "supplier_invoice_line") ?? null;

export async function loadPurchasing(signal: AbortSignal, week: { from: string; to: string }): Promise<PurchasingFigures> {
  const [weekCheck, yearCheck] = await Promise.all([
    getJson<ProcurementCheck>(`/api/admin/operations?view=procurement-check&from=${week.from}&to=${week.to}`, signal),
    getJson<ProcurementCheck>("/api/admin/operations?view=procurement-check", signal).catch(() => null),
  ]);
  return purchasingFigures(weekCheck, yearCheck);
}

export function purchasingFigures(weekCheck: ProcurementCheck, yearCheck: ProcurementCheck | null): PurchasingFigures {
  const week = invoiceGrain(weekCheck);
  const year = invoiceGrain(yearCheck);
  const unit = year?.missing?.unit;
  return {
    linesThisWeek: week && week.status !== "not_synced" && typeof week.rows === "number" ? week.rows : null,
    missingUnit: unit?.status === "measured" && typeof unit.missing === "number" ? unit.missing : null,
  };
}

/* ---------- People (HR only) ---------- */

type AttendancePayload = { range?: { from: string; to: string }; rows?: AttendanceRow[] };
type ComplaintsPayload = { complaints?: Array<{ id: string; created_at?: string | null; topic?: string | null; category?: string | null }> };

export type PeopleFigures = {
  /**
   * Worker-days to check this week, counted exactly as the attendance board's "לבדיקה" filter does
   * (`exception.flagged`: missing exit, over 12h, deviation, watch, no clock-in), over the same Sunday-first week.
   */
  toCheck: number | null;
  /** The Sunday the attendance board opens on (?week=). */
  week: string;
  /** Flagged worker-days per day over 14 days (spark); null when unknown. */
  flaggedPerDay: Array<number | null> | null;
  newComplaints: number | null;
  complaints: Array<{ id: string; created_at?: string | null }>;
};

export async function loadPeople(signal: AbortSignal, today: string = israelDate()): Promise<PeopleFigures> {
  const week = sundayOf(today);
  const from = sparkDays(today)[0] < week ? sparkDays(today)[0] : week;
  const [attendance, complaints] = await Promise.all([
    getJson<AttendancePayload>(`/api/admin/hr/attendance?from=${from}&to=${today}`, signal).catch(() => null),
    getJson<ComplaintsPayload>("/api/admin/hr/complaints?status=new", signal).catch(() => null),
  ]);
  if (!attendance && !complaints) throw new Error("PEOPLE_UNAVAILABLE");
  return peopleFigures(attendance, complaints, today);
}

export function peopleFigures(attendance: AttendancePayload | null, complaints: ComplaintsPayload | null, today: string, now: Date = new Date()): PeopleFigures {
  const week = sundayOf(today);
  const weekEnd = addIsraelDays(week, 6);
  const flagged = attendance?.rows ? decorate(attendance.rows, today, now).filter((row) => row.exception?.flagged) : null;
  return {
    toCheck: flagged ? flagged.filter((row) => row.work_date >= week && row.work_date <= weekEnd).length : null,
    week,
    flaggedPerDay: flagged ? dailyCounts(flagged.map((row) => row.work_date), today) : null,
    newComplaints: complaints?.complaints ? complaints.complaints.length : null,
    complaints: complaints?.complaints ?? [],
  };
}

/* ---------- "מה השתנה מאתמול" (§4.4): deterministic, at most 5 linked lines ---------- */

export type ChangeLine = { key: string; text: string; href: string; tone?: "late" | "due" };

export function changesSinceYesterday(input: {
  today: string;
  incoming?: IncomingOrder[] | null;
  production?: ProductionFigures | null;
  malfunctionsSince?: number | null;
  complaints?: Array<{ created_at?: string | null }> | null;
  syncLateHours?: number | null;
}): ChangeLine[] {
  const { today } = input;
  const yesterday = addIsraelDays(today, -1);
  const lines: ChangeLine[] = [];
  const fresh = input.incoming ? newSinceYesterday(input.incoming, today) : [];
  if (fresh.length) lines.push({ key: "pka", text: fresh.length === 1 ? "פק״ע חדשה מ-BINA ממתינה לשחרור" : `${fresh.length} פק״עות חדשות מ-BINA ממתינות לשחרור`, href: "/admin/release" });
  // Due yesterday and not done = became late today.
  const newlyLate = input.production?.rows.filter((row) => row.overdue && row.job.due_date?.slice(0, 10) === yesterday) ?? [];
  const lateTotal = input.production?.late ?? newlyLate.length;
  if (newlyLate.length === 1) lines.push({ key: "late", text: `${newlyLate[0].job.job_number} עברה למצב איחור`, href: `/admin/jobs?job=${encodeURIComponent(newlyLate[0].job.job_number)}`, tone: "late" });
  // The list it opens is every late job (עבודות ?f=late), so the line names that count too.
  else if (newlyLate.length > 1) lines.push({ key: "late", text: `${newlyLate.length} עבודות עברו למצב איחור${lateTotal > newlyLate.length ? ` (${lateTotal} באיחור בסך הכל)` : ""}`, href: "/admin/jobs?f=late", tone: "late" });
  if (input.malfunctionsSince) lines.push({ key: "malfunction", text: input.malfunctionsSince === 1 ? "תקלה חדשה דווחה ברצפה" : `${input.malfunctionsSince} תקלות חדשות דווחו ברצפה`, href: "/admin/reports?type=malfunction&status=open", tone: "late" });
  const newComplaints = (input.complaints ?? []).filter((row) => {
    const day = israelDayOf(row.created_at);
    return day !== null && day >= yesterday;
  }).length;
  if (newComplaints) lines.push({ key: "complaint", text: newComplaints === 1 ? "פניה חדשה של עובד" : `${newComplaints} פניות חדשות של עובדים`, href: "/admin/hr/complaints?status=new" });
  if (input.syncLateHours && input.syncLateHours >= 2) lines.push({ key: "sync", text: `BINA לא עודכן ${input.syncLateHours} שע׳`, href: "/admin/settings/sync", tone: input.syncLateHours >= 6 ? "late" : "due" });
  return lines.slice(0, 5);
}
