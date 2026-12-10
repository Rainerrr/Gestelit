import type { WorkerDayRow } from "@/lib/labor/reconciliation";
import type { DeviationStatus } from "@/lib/labor/labor-math";
import type { XlsxSheet } from "@/lib/export/xlsx";
import { STATUS_WORDS } from "@/lib/format/status-words";
import { pct } from "@/lib/format/display";

/**
 * נוכחות ושעות (admin spec §5.18, §6.6): pure helpers. Gross (ברוטו) = attendance time from the clock or the app
 * clock-in; net (נטו) = time worked at stations (setup + production + stoppage), the same base as the deviation.
 */

export type HrSettings = { ignorePct: number; alertPct: number; lowOutputPct: number; updatedAt: string | null };

export type AttendanceRow = WorkerDayRow & {
  deviation_pct: number | null;
  status: DeviationStatus;
  notified_at: string | null;
  reconciled_at?: string | null;
};

export type AttendanceResponse = { range: { from: string; to: string }; settings: HrSettings; rows: AttendanceRow[] };

export type MarkTone = "late" | "due" | "ok" | "neutral" | "muted";
export type Exception = {
  key: "onShift" | "missingExit" | "over12h" | "netOverGross" | "alert" | "toCheck" | "noClock";
  text: string;
  tone: MarkTone;
  flagged: boolean;
  /** Tooltip when the word alone does not say why (net over gross). */
  title?: string;
};

/** Station time above attendance time: a data-quality exception (a missed clock-in/out or a session left open). */
export const NET_OVER_GROSS_TITLE = "זמן העבודה בתחנות גבוה מזמן הנוכחות. כדאי לבדוק את הכניסה, היציאה ומשמרות שנשארו פתוחות.";
/** Net may exceed gross by this much (rounding, a minute of clock skew) before it is flagged. */
const NET_OVER_GROSS_SLACK_SECONDS = 5 * 60;

/** True when station (net) time exceeds attendance (gross) time beyond the slack. */
export const netOverGross = (gross: number | null | undefined, net: number) =>
  Boolean(gross && gross > 0 && net > gross + NET_OVER_GROSS_SLACK_SECONDS);

/**
 * The deviation to show for a day: null when net exceeds gross (the stored deviation is clamped to 0%, which would
 * read "0%" next to "לבדיקה"; the day is a data-quality exception, not a perfect day).
 */
export const deviationOf = (row: Pick<AttendanceRow, "gross_seconds" | "station_seconds" | "deviation_pct">) =>
  netOverGross(row.gross_seconds, row.station_seconds) ? null : row.deviation_pct;

/** An app shift whose last activity is this recent counts as still open. */
const OPEN_APP_SHIFT_MS = 20 * 60_000;
const TWELVE_HOURS = 12 * 3600;

export const rowKey = (row: Pick<AttendanceRow, "worker_id" | "work_date">) => `${row.worker_id}_${row.work_date}`;

/**
 * The one exception of a worker-day (R4: a normal day renders nothing).
 * Order: on shift → missing exit → 12h → net over gross (data quality) → deviation.
 */
export function exceptionOf(row: AttendanceRow, today: string, now: Date = new Date()): Exception | null {
  const openExternal = row.gross_source !== null && row.gross_source !== "app" && row.clock_in_at && !row.clock_out_at;
  const openApp = row.gross_source === "app" && row.clock_out_at && now.getTime() - new Date(row.clock_out_at).getTime() < OPEN_APP_SHIFT_MS;
  if (row.work_date === today && (openExternal || openApp)) return { key: "onShift", ...STATUS_WORDS.attendance.onShift, flagged: false };
  if (openExternal) return { key: "missingExit", ...STATUS_WORDS.attendance.missingExit, flagged: true };
  if ((row.gross_seconds ?? 0) > TWELVE_HOURS) return { key: "over12h", ...STATUS_WORDS.attendance.over12h, flagged: true };
  if (netOverGross(row.gross_seconds, row.station_seconds))
    return { key: "netOverGross", ...STATUS_WORDS.attendance.toCheck, title: NET_OVER_GROSS_TITLE, flagged: true };
  if (row.status === "alert") return { key: "alert", text: `חריגה ${pct(row.deviation_pct)}`, tone: "late", flagged: true };
  if (row.status === "watch") return { key: "toCheck", ...STATUS_WORDS.attendance.toCheck, flagged: true };
  if (row.status === "no_clock") return { key: "noClock", text: "חסרה כניסה", tone: "due", flagged: true };
  return null;
}

export const isOnShift = (exception: Exception | null) => exception?.key === "onShift";

/** Net share of gross, 0–100 (null without gross). */
export const netShare = (gross: number | null | undefined, net: number) => (gross && gross > 0 ? (net / gross) * 100 : null);

export type DecoratedRow = AttendanceRow & { key: string; exception: Exception | null };

/** Exceptions first (flagged, then on shift), then newest day, then worker name. */
export function decorate(rows: AttendanceRow[], today: string, now: Date = new Date()): DecoratedRow[] {
  return rows
    .map((row) => ({ ...row, key: rowKey(row), exception: exceptionOf(row, today, now) }))
    .sort((a, b) => {
      const rank = (row: DecoratedRow) => (row.exception?.flagged ? 0 : isOnShift(row.exception) ? 1 : 2);
      return rank(a) - rank(b) || b.work_date.localeCompare(a.work_date) || a.worker_name.localeCompare(b.worker_name, "he");
    });
}

export type WorkerWeek = {
  key: string;
  workerId: string;
  name: string;
  code: string;
  days: Record<string, DecoratedRow>;
  gross: number;
  net: number;
  flagged: number;
  onShift: boolean;
};

/** One row per worker for the week grid, exceptions first. Open shifts are not added to the gross total. */
export function byWorker(rows: DecoratedRow[]): WorkerWeek[] {
  const map = new Map<string, WorkerWeek>();
  for (const row of rows) {
    let week = map.get(row.worker_id);
    if (!week) {
      week = { key: row.worker_id, workerId: row.worker_id, name: row.worker_name, code: row.worker_code, days: {}, gross: 0, net: 0, flagged: 0, onShift: false };
      map.set(row.worker_id, week);
    }
    week.days[row.work_date] = row;
    week.net += row.station_seconds;
    if (!isOnShift(row.exception)) week.gross += row.gross_seconds ?? 0;
    if (row.exception?.flagged) week.flagged += 1;
    if (isOnShift(row.exception)) week.onShift = true;
  }
  return Array.from(map.values()).sort((a, b) => b.flagged - a.flagged || Number(b.onShift) - Number(a.onShift) || a.name.localeCompare(b.name, "he"));
}

export type Totals = { gross: number; net: number; flagged: number; onShift: number; days: number };

export function totalsOf(rows: DecoratedRow[]): Totals {
  const totals: Totals = { gross: 0, net: 0, flagged: 0, onShift: 0, days: rows.length };
  for (const row of rows) {
    totals.net += row.station_seconds;
    if (isOnShift(row.exception)) totals.onShift += 1;
    else totals.gross += row.gross_seconds ?? 0;
    if (row.exception?.flagged) totals.flagged += 1;
  }
  return totals;
}

/** Seconds → decimal hours (payroll Excel only), 2 decimals. */
export const hoursOf = (seconds: number | null | undefined) => (seconds === null || seconds === undefined ? null : Math.round(seconds / 36) / 100);
export const minutesOf = (seconds: number | null | undefined) => (seconds === null || seconds === undefined ? null : seconds / 60);

export const SOURCE_LABELS: Record<string, string> = { app: "אפליקציה", connecteam: "קונקטים", csv: "קובץ נוכחות" };

/**
 * Payroll workbook (§5.18, Oketz-ready order): מספר עובד, שם, תאריך, כניסה, יציאה, שעות ברוטו, שעות נטו (decimal
 * hours), then deviation, status and source. A second sheet sums per worker. Open shifts have no exit and no hours.
 */
export function payrollSheets(rows: DecoratedRow[]): XlsxSheet[] {
  const ordered = [...rows].sort((a, b) => a.worker_code.localeCompare(b.worker_code, "he", { numeric: true }) || a.work_date.localeCompare(b.work_date));
  const detail: XlsxSheet = {
    name: "פירוט",
    columns: [
      { key: "code", label: "מספר עובד", type: "id" },
      { key: "name", label: "שם", type: "text" },
      { key: "date", label: "תאריך", type: "date" },
      { key: "in", label: "כניסה", type: "datetime" },
      { key: "out", label: "יציאה", type: "datetime" },
      { key: "gross", label: "שעות ברוטו", type: "hours", sum: true },
      { key: "net", label: "שעות נטו", type: "hours", sum: true },
      { key: "deviation", label: "סטייה", type: "percent" },
      { key: "status", label: "מצב", type: "text" },
      { key: "source", label: "מקור הנוכחות", type: "text" },
    ],
    rows: ordered.map((row) => {
      const open = isOnShift(row.exception);
      return {
        code: row.worker_code,
        name: row.worker_name,
        date: row.work_date,
        in: row.clock_in_at,
        out: open ? null : row.clock_out_at,
        gross: open ? null : hoursOf(row.gross_seconds),
        net: hoursOf(row.station_seconds),
        deviation: deviationOf(row) === null ? null : (deviationOf(row) as number) / 100,
        status: row.exception?.text ?? "",
        source: row.gross_source ? SOURCE_LABELS[row.gross_source] ?? row.gross_source : "",
      };
    }),
  };
  const weeks = byWorker(rows).sort((a, b) => a.code.localeCompare(b.code, "he", { numeric: true }));
  const summary: XlsxSheet = {
    name: "סיכום לפי עובד",
    columns: [
      { key: "code", label: "מספר עובד", type: "id" },
      { key: "name", label: "שם", type: "text" },
      { key: "days", label: "ימי עבודה", type: "integer", sum: true },
      { key: "gross", label: "שעות ברוטו", type: "hours", sum: true },
      { key: "net", label: "שעות נטו", type: "hours", sum: true },
      { key: "share", label: "נטו מתוך ברוטו", type: "percent" },
      { key: "flagged", label: "ימים לבדיקה", type: "integer", sum: true },
    ],
    rows: weeks.map((week) => {
      const share = netShare(week.gross, week.net);
      return {
        code: week.code,
        name: week.name,
        days: Object.keys(week.days).length,
        gross: hoursOf(week.gross),
        net: hoursOf(week.net),
        share: share === null ? null : share / 100,
        flagged: week.flagged,
      };
    }),
  };
  return [detail, summary];
}
