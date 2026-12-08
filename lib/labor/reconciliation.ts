import {
  classifyDeviation,
  computeDeviationPct,
  formatMinutesHe,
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

export const deviationNotificationText = (row: ReconciliationRow, alertPct: number) => {
  const [y, m, d] = row.work_date.split("-");
  return {
    title: `סטיית נוכחות: ${row.worker_name}`,
    message: `${d}.${m}.${y}: ${row.deviation_pct ?? 0}% מזמן הנוכחות ללא עבודה בתחנה (נוכחות ${formatMinutesHe(row.gross_seconds)}, בתחנה ${formatMinutesHe(row.station_seconds)}). סף התראה ${alertPct}%.`,
  };
};
