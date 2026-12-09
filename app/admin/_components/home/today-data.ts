/**
 * היום (admin spec §5.2, §6.1): the sources of the owner board and the pure derivations behind every figure.
 * Each area row loads on its own (a failed source shows "—" in its row only). GET only, existing endpoints only.
 * The derivations are pure so the figure counts and the lists they link to agree, and so they are unit-tested.
 */

import type { LiveJobProgress } from "@/lib/types";
import type { RouteStep } from "@/components/kit/data/route-track";
import { buildOverview, israelDate } from "@/lib/manufacturing/overview";
import { getJson } from "./use-source";

/* ---------- Dates (Asia/Jerusalem business days) ---------- */

export const addIsraelDays = (day: string, days: number) => {
  const at = new Date(`${day}T12:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};

/** Israel calendar day of an ISO timestamp (or a YYYY-MM-DD date). */
export const israelDayOf = (value: string | null | undefined) => {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : israelDate(at);
};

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

export function productionFigures(payload: OverviewPayload, today: string): ProductionFigures {
  const overview = buildOverview(payload.jobs ?? [], today, false);
  const lateRows = overview.rows.filter((row) => row.overdue);
  const topLate = [...lateRows].sort((a, b) => (a.job.due_date ?? "").localeCompare(b.job.due_date ?? ""))[0] ?? null;
  return {
    rows: overview.rows,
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

type RecentSessions = { sessions?: Array<{ endedAt?: string | null; startedAt?: string | null }> };
type WorkersPayload = { workers?: Array<{ worker?: { is_active?: boolean; role?: string }; sessionCount?: number }> };

export type FloorAdoption = {
  /** Latest ended shift (ISO), null when none in 90 days. */
  lastShift: string | null;
  /** Active workers with at least one shift ever / active workers. */
  reporting: number | null;
  workers: number | null;
};

export async function loadFloor(signal: AbortSignal): Promise<FloorAdoption> {
  const [sessions, workers] = await Promise.all([
    getJson<RecentSessions>("/api/admin/dashboard/recent-sessions?limit=1", signal),
    getJson<WorkersPayload>("/api/admin/workers", signal).catch(() => null),
  ]);
  return floorAdoption(sessions, workers);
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
};

type TeamSummaryLite = { totals?: { activities?: number; overdue_follow_ups?: number } };
type TeamQuotesLite = { stale?: Array<{ customer_name?: string | null; days_waiting?: number }> };

export async function loadSales(signal: AbortSignal): Promise<SalesFigures> {
  const [summary, quotes] = await Promise.all([
    getJson<TeamSummaryLite>("/api/sales/team/summary?period=today", signal),
    getJson<TeamQuotesLite>("/api/sales/quotes/team", signal).catch(() => null),
  ]);
  return salesFigures(summary, quotes);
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

type AttendancePayload = { range?: { from: string; to: string }; rows?: Array<{ status?: string; work_date?: string }> };
type ComplaintsPayload = { complaints?: Array<{ id: string; created_at?: string | null; topic?: string | null; category?: string | null }> };

export type PeopleFigures = {
  /** Worker-days to check (deviation at the alert threshold) in the range. */
  toCheck: number | null;
  range: { from: string; to: string } | null;
  newComplaints: number | null;
  complaints: Array<{ id: string; created_at?: string | null }>;
};

export async function loadPeople(signal: AbortSignal): Promise<PeopleFigures> {
  const [attendance, complaints] = await Promise.all([
    getJson<AttendancePayload>("/api/admin/hr/attendance", signal).catch(() => null),
    getJson<ComplaintsPayload>("/api/admin/hr/complaints?status=new", signal).catch(() => null),
  ]);
  if (!attendance && !complaints) throw new Error("PEOPLE_UNAVAILABLE");
  return peopleFigures(attendance, complaints);
}

export function peopleFigures(attendance: AttendancePayload | null, complaints: ComplaintsPayload | null): PeopleFigures {
  return {
    toCheck: attendance?.rows ? attendance.rows.filter((row) => row.status === "alert").length : null,
    range: attendance?.range ?? null,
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
  if (newlyLate.length === 1) lines.push({ key: "late", text: `${newlyLate[0].job.job_number} עברה למצב איחור`, href: `/admin/jobs?job=${encodeURIComponent(newlyLate[0].job.job_number)}`, tone: "late" });
  else if (newlyLate.length > 1) lines.push({ key: "late", text: `${newlyLate.length} עבודות עברו למצב איחור`, href: "/admin/jobs?due=late", tone: "late" });
  if (input.malfunctionsSince) lines.push({ key: "malfunction", text: input.malfunctionsSince === 1 ? "תקלה חדשה דווחה ברצפה" : `${input.malfunctionsSince} תקלות חדשות דווחו ברצפה`, href: "/admin/reports?type=malfunction&status=open", tone: "late" });
  const newComplaints = (input.complaints ?? []).filter((row) => {
    const day = israelDayOf(row.created_at);
    return day !== null && day >= yesterday;
  }).length;
  if (newComplaints) lines.push({ key: "complaint", text: newComplaints === 1 ? "פניה חדשה של עובד" : `${newComplaints} פניות חדשות של עובדים`, href: "/admin/hr/complaints?status=new" });
  if (input.syncLateHours && input.syncLateHours >= 2) lines.push({ key: "sync", text: `BINA לא עודכן ${input.syncLateHours} שע׳`, href: "/admin/settings/sync", tone: input.syncLateHours >= 6 ? "late" : "due" });
  return lines.slice(0, 5);
}
