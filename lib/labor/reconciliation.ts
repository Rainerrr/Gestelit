import {
  classifyDeviation,
  computeDeviationPct,
  type DeviationStatus,
  type DeviationThresholds,
} from "./labor-math";

/** Columns of mart_worker_day used by reconciliation and the labour report. */
export type WorkerDayRow = {
  worker_id: string;
  work_date: string;
  worker_name: string;
  worker_code: string;
  department: string | null;
  clock_in_at: string | null;
  clock_out_at: string | null;
  gross_source: "app" | "connecteam" | "csv" | null;
  gross_seconds: number | null;
  app_clock_in_at: string | null;
  session_count: number;
  station_seconds: number;
  production_seconds: number;
  setup_seconds: number;
  stoppage_seconds: number;
  idle_seconds: number | null;
  first_session_at: string | null;
  first_production_at: string | null;
  first_production_delay_seconds: number | null;
  good_units: number;
  scrap_units: number;
};

export type ReconciliationRow = {
  worker_id: string;
  work_date: string;
  worker_name: string;
  gross_source: WorkerDayRow["gross_source"];
  gross_seconds: number | null;
  station_seconds: number;
  production_seconds: number;
  deviation_pct: number | null;
  status: DeviationStatus;
};

export const buildReconciliation = (
  rows: WorkerDayRow[],
  thresholds: DeviationThresholds,
): ReconciliationRow[] =>
  rows.map((row) => {
    const deviation = computeDeviationPct(row.gross_seconds, row.station_seconds);
    return {
      worker_id: row.worker_id,
      work_date: row.work_date,
      worker_name: row.worker_name,
      gross_source: row.gross_source,
      gross_seconds: row.gross_seconds,
      station_seconds: row.station_seconds,
      production_seconds: row.production_seconds,
      deviation_pct: deviation,
      status: classifyDeviation(deviation, thresholds),
    };
  });

/**
 * Which rows raise an attendance_deviation notification: alert status, a finished
 * day (before today in Israel), and not notified before.
 */
export const rowsToNotify = (
  rows: ReconciliationRow[],
  alreadyNotified: Set<string>,
  todayIsrael: string,
): ReconciliationRow[] =>
  rows.filter(
    (row) =>
      row.status === "alert" &&
      row.work_date < todayIsrael &&
      !alreadyNotified.has(`${row.worker_id}|${row.work_date}`),
  );

/**
 * Notification text for one finished day: the date and how many worker-days crossed the
 * alert threshold. No worker name, minutes or percentages: notifications reach the
 * general admin bell, the details stay on the HR-guarded attendance screen (Q1).
 */
export const deviationNotificationText = (workDate: string, count: number, alertPct: number) => {
  const [y, m, d] = workDate.split("-");
  return {
    title: "סטיות נוכחות לבדיקה",
    message: `${d}.${m}.${y}: ${count === 1 ? "יום עבודה אחד" : `${count} ימי עבודה`} מעל סף ההתראה (${alertPct}%). הפרטים במסך הנוכחות.`,
  };
};

/** Groups the rows to notify by work date (one notification per finished day). */
export const groupByWorkDate = <T extends { work_date: string }>(rows: T[]): Map<string, T[]> => {
  const map = new Map<string, T[]>();
  for (const row of rows) map.set(row.work_date, [...(map.get(row.work_date) ?? []), row]);
  return map;
};
