import { createServiceSupabase } from "@/lib/supabase/client";
import { createNotification } from "@/lib/data/notifications";
import { fetchHrSettings } from "@/lib/data/attendance";
import { israelDateOf } from "@/lib/labor/labor-math";
import {
  buildReconciliation,
  deviationNotificationText,
  groupByWorkDate,
  rowsToNotify,
  type ReconciliationRow,
  type WorkerDayRow,
} from "@/lib/labor/reconciliation";

/** HR-sensitive. Callers must have passed canAccessHr(user) or be the protected cron route. */

const WORKER_DAY_COLUMNS =
  "worker_id,work_date,worker_name,worker_code,department,clock_in_at,clock_out_at,gross_source,gross_seconds,app_clock_in_at,session_count,station_seconds,production_seconds,setup_seconds,stoppage_seconds,idle_seconds,first_session_at,first_production_at,first_production_delay_seconds,good_units,scrap_units";

export async function fetchWorkerDays(range: { from: string; to: string }, workerId?: string) {
  // labor_worker_days filters sessions and attendance by the range before aggregating
  // (the mart_worker_day view would read the whole history first).
  let query = createServiceSupabase()
    .rpc("labor_worker_days", { p_from: range.from, p_to: range.to })
    .select(WORKER_DAY_COLUMNS)
    .order("work_date", { ascending: false })
    .order("worker_name", { ascending: true })
    .limit(2000);
  if (workerId) query = query.eq("worker_id", workerId);
  const { data, error } = await query;
  if (error) throw new Error("WORKER_DAY_UNAVAILABLE");
  return (data ?? []) as WorkerDayRow[];
}

export type ReconcileResult = {
  rows: (ReconciliationRow & { notified_at: string | null })[];
  thresholds: { ignorePct: number; alertPct: number };
  notified: number;
  notifyFailed: number;
};

/**
 * Daily reconciliation: gross (Connecteam / CSV / in-app clock-in) vs time in station,
 * classified by the hr_settings thresholds. Stores the result per worker-day and raises
 * one attendance_deviation notification per finished day with alerting worker-days
 * (date and count only; the details stay on the HR screen).
 */
export async function reconcileAttendance(
  range: { from: string; to: string },
  options: { notify: boolean; now?: Date } = { notify: true },
): Promise<ReconcileResult> {
  const db = createServiceSupabase();
  const settings = await fetchHrSettings();
  const thresholds = { ignorePct: settings.ignorePct, alertPct: settings.alertPct };
  const days = await fetchWorkerDays(range);
  const rows = buildReconciliation(days, thresholds);

  const { data: existing, error: existingError } = await db
    .from("attendance_reconciliations")
    .select("worker_id,work_date,notified_at")
    .gte("work_date", range.from)
    .lte("work_date", range.to);
  if (existingError) throw new Error("RECONCILIATION_UNAVAILABLE");
  const notifiedAt = new Map<string, string>();
  for (const row of existing ?? []) {
    if (row.notified_at) notifiedAt.set(`${row.worker_id}|${row.work_date}`, row.notified_at as string);
  }

  const now = options.now ?? new Date();
  const reconciledAt = now.toISOString();
  if (rows.length > 0) {
    const payload = rows.map((row) => ({
      worker_id: row.worker_id,
      work_date: row.work_date,
      gross_source: row.gross_source,
      gross_seconds: row.gross_seconds,
      station_seconds: row.station_seconds,
      production_seconds: row.production_seconds,
      deviation_pct: row.deviation_pct,
      status: row.status,
      ignore_pct: thresholds.ignorePct,
      alert_pct: thresholds.alertPct,
      reconciled_at: reconciledAt,
    }));
    for (let i = 0; i < payload.length; i += 500) {
      const { error } = await db
        .from("attendance_reconciliations")
        .upsert(payload.slice(i, i + 500), { onConflict: "worker_id,work_date" });
      if (error) throw new Error("RECONCILIATION_SAVE_FAILED");
    }
  }

  let notified = 0;
  let notifyFailed = 0;
  if (options.notify) {
    const targets = rowsToNotify(rows, new Set(notifiedAt.keys()), israelDateOf(now));
    for (const [workDate, dayRows] of groupByWorkDate(targets)) {
      const text = deviationNotificationText(workDate, dayRows.length, thresholds.alertPct);
      try {
        // Type and action are allowed by the integration migration 20261210190000.
        await createNotification({
          notification_type: "attendance_deviation",
          title: text.title,
          message: text.message,
          action_type: "view_attendance",
          action_payload: { url: `/admin/hr/attendance?date=${workDate}`, work_date: workDate, count: dayRows.length },
        });
        const { error } = await db
          .from("attendance_reconciliations")
          .update({ notified_at: reconciledAt })
          .eq("work_date", workDate)
          .in("worker_id", dayRows.map((row) => row.worker_id));
        if (error) throw new Error(error.message);
        for (const row of dayRows) notifiedAt.set(`${row.worker_id}|${row.work_date}`, reconciledAt);
        notified += 1;
      } catch (error) {
        notifyFailed += 1;
        console.error("[attendance-reconciliation] notification failed", error instanceof Error ? error.message : "UNKNOWN");
      }
    }
  }

  return {
    rows: rows.map((row) => ({ ...row, notified_at: notifiedAt.get(`${row.worker_id}|${row.work_date}`) ?? null })),
    thresholds,
    notified,
    notifyFailed,
  };
}
