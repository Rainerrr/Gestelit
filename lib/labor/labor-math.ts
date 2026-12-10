/**
 * Pure labour math (plan 2.4). The SQL view `mart_worker_day` implements the
 * same rules; tests/sql/labor-marts.sql checks the view against the same
 * 7:00 / 7:04 / 8:27 example that tests/unit/labor-math.test.ts checks here.
 */

export type MachineStateKey = "production" | "setup" | "stoppage";
export type AttendanceSource = "app" | "connecteam" | "csv";

export type AttendancePunch = {
  source: AttendanceSource;
  clockInAt: string;
  clockOutAt: string | null;
};

export type SessionSpan = {
  id: string;
  startedAt: string;
  endedAt: string | null;
  forcedClosedAt?: string | null;
  lastSeenAt: string;
};

export type StatusSpan = {
  sessionId: string;
  startedAt: string;
  endedAt: string | null;
  machineState: MachineStateKey;
  goodUnits?: number;
  scrapUnits?: number;
};

export type WorkerDay = {
  clockInAt: string | null;
  clockOutAt: string | null;
  grossSource: AttendanceSource | null;
  grossSeconds: number | null;
  stationSeconds: number;
  productionSeconds: number;
  setupSeconds: number;
  stoppageSeconds: number;
  idleSeconds: number | null;
  firstProductionAt: string | null;
  firstProductionDelaySeconds: number | null;
  goodUnits: number;
  scrapUnits: number;
};

const ms = (iso: string) => new Date(iso).getTime();
const secondsBetween = (startMs: number, endMs: number) =>
  Math.max(0, Math.floor((endMs - startMs) / 1000));

/** Session end used everywhere: ended, force-closed, or last heartbeat for an open session. */
export const sessionEndMs = (session: SessionSpan) =>
  session.endedAt
    ? ms(session.endedAt)
    : session.forcedClosedAt
      ? ms(session.forcedClosedAt)
      : Math.max(ms(session.lastSeenAt), ms(session.startedAt));

/**
 * Compute one worker's day.
 * - Gross: external punches (Connecteam preferred over CSV) summed; otherwise the
 *   in-app clock-in until its clock-out or the last session activity.
 * - Time in station: sum of session durations.
 * - Production / setup / stoppage: status time clipped to its session.
 * - First production delay: first production start minus clock-in.
 */
export const computeWorkerDay = (input: {
  attendance: AttendancePunch[];
  sessions: SessionSpan[];
  events: StatusSpan[];
}): WorkerDay => {
  const sessionsById = new Map(input.sessions.map((s) => [s.id, s]));

  let stationSeconds = 0;
  let lastActivityMs: number | null = null;
  for (const session of input.sessions) {
    const end = sessionEndMs(session);
    stationSeconds += secondsBetween(ms(session.startedAt), end);
    lastActivityMs = lastActivityMs === null ? end : Math.max(lastActivityMs, end);
  }

  const totals: Record<MachineStateKey, number> = { production: 0, setup: 0, stoppage: 0 };
  let firstProductionMs: number | null = null;
  let goodUnits = 0;
  let scrapUnits = 0;
  for (const event of input.events) {
    const session = sessionsById.get(event.sessionId);
    if (!session) continue;
    const sessionEnd = sessionEndMs(session);
    const start = Math.max(ms(event.startedAt), ms(session.startedAt));
    const end = Math.min(event.endedAt ? ms(event.endedAt) : sessionEnd, sessionEnd);
    const seconds = secondsBetween(start, end);
    totals[event.machineState] += seconds;
    goodUnits += event.goodUnits ?? 0;
    scrapUnits += event.scrapUnits ?? 0;
    if (event.machineState === "production" && seconds > 0) {
      firstProductionMs = firstProductionMs === null ? start : Math.min(firstProductionMs, start);
    }
  }

  const external = input.attendance.filter((a) => a.source !== "app");
  const preferred: AttendanceSource | null = external.some((a) => a.source === "connecteam")
    ? "connecteam"
    : external.length > 0
      ? "csv"
      : null;
  const app = input.attendance.find((a) => a.source === "app") ?? null;

  let clockInMs: number | null = null;
  let clockOutMs: number | null = null;
  let grossSource: AttendanceSource | null = null;
  let grossSeconds: number | null = null;

  if (preferred) {
    const punches = external.filter((a) => a.source === preferred);
    grossSource = preferred;
    clockInMs = Math.min(...punches.map((p) => ms(p.clockInAt)));
    const outs = punches.filter((p) => p.clockOutAt).map((p) => ms(p.clockOutAt as string));
    clockOutMs = outs.length > 0 ? Math.max(...outs) : null;
    const hasOpen = punches.some((p) => !p.clockOutAt);
    grossSeconds = hasOpen
      ? null
      : punches.reduce((acc, p) => acc + secondsBetween(ms(p.clockInAt), ms(p.clockOutAt as string)), 0);
  } else if (app) {
    grossSource = "app";
    clockInMs = ms(app.clockInAt);
    clockOutMs = app.clockOutAt ? ms(app.clockOutAt) : lastActivityMs;
    grossSeconds = clockOutMs !== null && clockOutMs >= clockInMs ? secondsBetween(clockInMs, clockOutMs) : null;
  }

  return {
    clockInAt: clockInMs === null ? null : new Date(clockInMs).toISOString(),
    clockOutAt: clockOutMs === null ? null : new Date(clockOutMs).toISOString(),
    grossSource,
    grossSeconds,
    stationSeconds,
    productionSeconds: totals.production,
    setupSeconds: totals.setup,
    stoppageSeconds: totals.stoppage,
    idleSeconds: grossSeconds === null ? null : Math.max(0, grossSeconds - stationSeconds),
    firstProductionAt: firstProductionMs === null ? null : new Date(firstProductionMs).toISOString(),
    firstProductionDelaySeconds:
      clockInMs !== null && firstProductionMs !== null ? secondsBetween(clockInMs, firstProductionMs) : null,
    goodUnits,
    scrapUnits,
  };
};

// ---------------------------------------------------------------------------
// Gross vs app reconciliation (C6 thresholds come from hr_settings, never constants)

export type DeviationThresholds = { ignorePct: number; alertPct: number };
export type DeviationStatus = "ok" | "watch" | "alert" | "no_clock";

/** Share of gross time not covered by time in station, in percent (2 decimals). */
export const computeDeviationPct = (
  grossSeconds: number | null | undefined,
  stationSeconds: number,
): number | null => {
  if (grossSeconds === null || grossSeconds === undefined || grossSeconds <= 0) return null;
  const uncovered = Math.max(0, grossSeconds - Math.max(0, stationSeconds));
  return Math.round((uncovered / grossSeconds) * 10000) / 100;
};

/**
 * up to ignore %  -> ok (no alert, "עשרה אחוז, אל תגיד לי")
 * above ignore %  -> watch (shown, no alert)
 * at/above alert % -> alert (notification)
 * no gross         -> no_clock
 */
export const classifyDeviation = (
  deviationPct: number | null,
  thresholds: DeviationThresholds,
): DeviationStatus => {
  if (deviationPct === null) return "no_clock";
  if (deviationPct >= thresholds.alertPct) return "alert";
  if (deviationPct > thresholds.ignorePct) return "watch";
  return "ok";
};

export const validateThresholds = (input: {
  ignorePct: unknown;
  alertPct: unknown;
  lowOutputPct?: unknown;
}): { ok: true; value: { ignorePct: number; alertPct: number; lowOutputPct?: number } } | { ok: false; error: string } => {
  const ignorePct = Number(input.ignorePct);
  const alertPct = Number(input.alertPct);
  if (!Number.isFinite(ignorePct) || ignorePct < 0 || ignorePct > 100) return { ok: false, error: "INVALID_IGNORE_PCT" };
  if (!Number.isFinite(alertPct) || alertPct < 0 || alertPct > 100) return { ok: false, error: "INVALID_ALERT_PCT" };
  if (ignorePct > alertPct) return { ok: false, error: "IGNORE_ABOVE_ALERT" };
  if (input.lowOutputPct === undefined) return { ok: true, value: { ignorePct, alertPct } };
  const lowOutputPct = Number(input.lowOutputPct);
  if (!Number.isFinite(lowOutputPct) || lowOutputPct <= 0 || lowOutputPct > 200) return { ok: false, error: "INVALID_LOW_OUTPUT_PCT" };
  return { ok: true, value: { ignorePct, alertPct, lowOutputPct } };
};

// ---------------------------------------------------------------------------
// Output vs rated machine speed (G16)

export type RatedComparison = {
  unitsPerHour: number | null;
  pctOfRated: number | null;
  isLow: boolean;
};

export const compareToRated = (input: {
  goodUnits: number;
  productionSeconds: number;
  ratedUnitsPerHour: number | null | undefined;
  lowOutputPct: number;
}): RatedComparison => {
  const unitsPerHour =
    input.productionSeconds > 0 ? input.goodUnits / (input.productionSeconds / 3600) : null;
  const rated = input.ratedUnitsPerHour && input.ratedUnitsPerHour > 0 ? input.ratedUnitsPerHour : null;
  const pctOfRated = unitsPerHour !== null && rated ? (unitsPerHour / rated) * 100 : null;
  return {
    unitsPerHour,
    pctOfRated,
    isLow: pctOfRated !== null && pctOfRated < input.lowOutputPct,
  };
};

// ---------------------------------------------------------------------------
// Labour cost per PKA (admin/HR only; rates never leave the HR API layer)

export type HourlyRate = { workerId: string; hourlyRate: number; effectiveFrom: string };

/** Rate in force on a date: the latest effective_from on or before it. */
export const pickRate = (rates: HourlyRate[], workerId: string, workDate: string): number | null => {
  let best: HourlyRate | null = null;
  for (const rate of rates) {
    if (rate.workerId !== workerId || rate.effectiveFrom > workDate) continue;
    if (!best || rate.effectiveFrom > best.effectiveFrom) best = rate;
  }
  return best ? best.hourlyRate : null;
};

export type JobLaborRow = {
  workDate: string;
  jobId: string;
  workerId: string;
  totalSeconds: number;
  productionSeconds: number;
};

export type JobCost = {
  cost: number;
  costedSeconds: number;
  uncostedSeconds: number;
};

/** Cost = hours at the job x the worker's rate on that day. Hours without a rate are counted, not guessed. */
export const costJobLabor = (rows: JobLaborRow[], rates: HourlyRate[]): Map<string, JobCost> => {
  const result = new Map<string, JobCost>();
  for (const row of rows) {
    const current = result.get(row.jobId) ?? { cost: 0, costedSeconds: 0, uncostedSeconds: 0 };
    const rate = pickRate(rates, row.workerId, row.workDate);
    if (rate === null) {
      current.uncostedSeconds += row.totalSeconds;
    } else {
      current.cost += (row.totalSeconds / 3600) * rate;
      current.costedSeconds += row.totalSeconds;
    }
    result.set(row.jobId, current);
  }
  for (const value of result.values()) value.cost = Math.round(value.cost * 100) / 100;
  return result;
};

// ---------------------------------------------------------------------------
// Formatting

export const formatMinutesHe = (seconds: number | null | undefined): string => {
  if (seconds === null || seconds === undefined) return "—";
  const minutes = Math.round(seconds / 60);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} דק׳`;
  if (m === 0) return `${h} שע׳`;
  return `${h} שע׳ ${m} דק׳`;
};

export const formatClockHe = (iso: string | null | undefined): string => {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("he-IL", {
    timeZone: "Asia/Jerusalem",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
};

export const israelDateOf = (iso: string | Date): string =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(typeof iso === "string" ? new Date(iso) : iso);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Validated, bounded report range (default: last 7 days, max 93 days). */
export const parseLaborRange = (
  from: string | null,
  to: string | null,
  now = new Date(),
): { from: string; to: string } | null => {
  const today = israelDateOf(now);
  const end = to ?? today;
  const start = from ?? israelDateOf(new Date(new Date(`${end}T12:00:00Z`).getTime() - 6 * 86400000));
  if (!DATE_RE.test(start) || !DATE_RE.test(end) || start > end) return null;
  const span = (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000;
  if (!Number.isFinite(span) || span > 93) return null;
  return { from: start, to: end };
};
