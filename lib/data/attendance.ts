import { createServiceSupabase } from "@/lib/supabase/client";
import type { ParsedPunch } from "@/lib/labor/attendance-csv";
import {
  toAttendanceRows,
  type AttendanceInsertRow,
  type ExternalClockEntry,
} from "@/lib/integrations/connecteam";
import type { HourlyRate } from "@/lib/labor/labor-math";
import { clockOutError, jerusalemLocalIso } from "@/lib/labor/clock-in-correction";

/**
 * HR-sensitive data access (attendance, rates, thresholds). Server only.
 * Callers must have passed canAccessHr(user) — except recordAppClockIn, which the
 * worker app triggers when the worker opens a station session (POST /api/sessions) and
 * returns nothing sensitive. It is not called from the code-only login (anyone who
 * guesses a worker code could otherwise set the day's clock-in); HR can correct it.
 */

export type HrSettings = {
  ignorePct: number;
  alertPct: number;
  lowOutputPct: number;
  updatedAt: string | null;
};

export const DEFAULT_HR_SETTINGS: HrSettings = {
  ignorePct: 10,
  alertPct: 50,
  lowOutputPct: 80,
  updatedAt: null,
};

/**
 * In-app clock-in at the worker's first action of the day (decision Q11).
 * Idempotent per Israel calendar day; never throws so it can't block the worker flow.
 */
export async function recordAppClockIn(workerId: string, at: Date = new Date()): Promise<string | null> {
  try {
    const { data, error } = await createServiceSupabase().rpc("record_worker_clock_in", {
      p_worker_id: workerId,
      p_at: at.toISOString(),
    });
    if (error) {
      console.error("[attendance] clock-in failed", error.message);
      return null;
    }
    return (data as string | null) ?? null;
  } catch (error) {
    console.error("[attendance] clock-in failed", error);
    return null;
  }
}

/**
 * HR correction of an in-app clock-in: replaces the day's app clock-in (or adds a missing one).
 * The first recorded time, the actor, the time and the reason are kept on the row.
 */
export async function correctAppClockIn(
  input: { workerId: string; workDate: string; time: string; note: string },
  actorId: string,
): Promise<string> {
  const { data, error } = await createServiceSupabase().rpc("correct_app_clock_in", {
    p_worker_id: input.workerId,
    p_work_date: input.workDate,
    p_local_time: input.time,
    p_actor: actorId,
    p_note: input.note,
  });
  if (error) {
    const known = /(CLOCK_IN_[A-Z_]+|WORKER_NOT_FOUND|INVALID_CLOCK_IN)/.exec(error.message ?? "");
    throw new Error(known ? known[1] : "CLOCK_IN_CORRECTION_FAILED");
  }
  return data as string;
}

/**
 * HR correction of an in-app clock-out (admin spec §5.18). Sets the day's app clock-out, which the labour functions
 * already prefer over the last action (COALESCE(app.clock_out_at, last activity)). Needs the day's app clock-in.
 * Audit: corrected_by / corrected_at, and the reason (with the replaced stored time, if any) appended to the note.
 */
export async function correctAppClockOut(
  input: { workerId: string; workDate: string; time: string; note: string },
  actorId: string,
  now: Date = new Date(),
): Promise<string> {
  const supabase = createServiceSupabase();
  const { data: row, error: readError } = await supabase
    .from("worker_attendance")
    .select("id,clock_in_at,clock_out_at,note")
    .eq("worker_id", input.workerId)
    .eq("work_date", input.workDate)
    .eq("source", "app")
    .maybeSingle();
  if (readError) throw new Error("CLOCK_OUT_CORRECTION_FAILED");
  const clockOutAt = jerusalemLocalIso(input.workDate, input.time);
  const invalid = clockOutError(clockOutAt, row?.clock_in_at ?? null, now);
  if (invalid || !row) throw new Error(invalid ?? "CLOCK_OUT_NO_CLOCK_IN");
  const previous = row.clock_out_at
    ? new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(row.clock_out_at))
    : null;
  const entry = `יציאה ${input.time}${previous ? ` (היה ${previous})` : ""}: ${input.note}`;
  const note = (row.note ? `${row.note} · ${entry}` : entry).slice(-500);
  const { error } = await supabase
    .from("worker_attendance")
    .update({ clock_out_at: clockOutAt, corrected_by: actorId, corrected_at: now.toISOString(), note, updated_at: now.toISOString() })
    .eq("id", row.id);
  if (error) throw new Error("CLOCK_OUT_CORRECTION_FAILED");
  return clockOutAt;
}

export async function fetchHrSettings(): Promise<HrSettings> {
  const { data, error } = await createServiceSupabase()
    .from("hr_settings")
    .select("deviation_ignore_pct,deviation_alert_pct,low_output_pct,updated_at")
    .eq("id", true)
    .maybeSingle();
  if (error) throw new Error("HR_SETTINGS_UNAVAILABLE");
  if (!data) return DEFAULT_HR_SETTINGS;
  return {
    ignorePct: Number(data.deviation_ignore_pct),
    alertPct: Number(data.deviation_alert_pct),
    lowOutputPct: Number(data.low_output_pct),
    updatedAt: data.updated_at,
  };
}

export async function updateHrSettings(
  values: { ignorePct: number; alertPct: number; lowOutputPct?: number },
  actorId: string,
): Promise<HrSettings> {
  const row: Record<string, unknown> = {
    id: true,
    deviation_ignore_pct: values.ignorePct,
    deviation_alert_pct: values.alertPct,
    updated_by: actorId,
    updated_at: new Date().toISOString(),
  };
  if (values.lowOutputPct !== undefined) row.low_output_pct = values.lowOutputPct;
  const { error } = await createServiceSupabase().from("hr_settings").upsert(row, { onConflict: "id" });
  if (error) throw new Error("HR_SETTINGS_SAVE_FAILED");
  return fetchHrSettings();
}

export async function fetchHourlyRates(workerIds?: string[]): Promise<HourlyRate[]> {
  let query = createServiceSupabase()
    .from("worker_hourly_rates")
    .select("worker_id,hourly_rate,effective_from")
    .order("effective_from", { ascending: true });
  if (workerIds) {
    if (workerIds.length === 0) return [];
    query = query.in("worker_id", workerIds);
  }
  const { data, error } = await query;
  if (error) throw new Error("HOURLY_RATES_UNAVAILABLE");
  return (data ?? []).map((r) => ({
    workerId: r.worker_id as string,
    hourlyRate: Number(r.hourly_rate),
    effectiveFrom: r.effective_from as string,
  }));
}

export async function setHourlyRate(
  input: { workerId: string; hourlyRate: number; effectiveFrom: string },
  actorId: string,
): Promise<void> {
  const { error } = await createServiceSupabase().from("worker_hourly_rates").upsert(
    {
      worker_id: input.workerId,
      hourly_rate: input.hourlyRate,
      effective_from: input.effectiveFrom,
      created_by: actorId,
    },
    { onConflict: "worker_id,effective_from" },
  );
  if (error) throw new Error("HOURLY_RATE_SAVE_FAILED");
}

async function upsertAttendanceRows(rows: AttendanceInsertRow[], actorId: string | null) {
  if (rows.length === 0) return 0;
  const db = createServiceSupabase();
  let written = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500).map((row) => ({
      ...row,
      created_by: actorId,
      updated_at: new Date().toISOString(),
    }));
    const { error } = await db
      .from("worker_attendance")
      .upsert(chunk, { onConflict: "source,external_id" });
    if (error) throw new Error(`ATTENDANCE_UPSERT_FAILED: ${error.message}`);
    written += chunk.length;
  }
  return written;
}

/** Upsert entries pulled from Connecteam (cron path). Matching is by workers.external_hr_id. */
export async function upsertConnecteamEntries(entries: ExternalClockEntry[]) {
  const ids = Array.from(new Set(entries.map((e) => e.externalHrId)));
  const map = new Map<string, string>();
  if (ids.length > 0) {
    const { data, error } = await createServiceSupabase()
      .from("workers")
      .select("id,external_hr_id")
      .in("external_hr_id", ids);
    if (error) throw new Error("WORKER_LOOKUP_FAILED");
    for (const w of data ?? []) map.set(w.external_hr_id as string, w.id as string);
  }
  const { rows, unmatched } = toAttendanceRows(entries, map, "connecteam", `connecteam:${new Date().toISOString()}`);
  const written = await upsertAttendanceRows(rows, null);
  return { written, unmatched: unmatched.length };
}

export type ImportResult = {
  written: number;
  unknownWorkers: { line: number; worker: string }[];
  workDates: string[];
};

/** CSV import: match each punch by worker code or by external HR id, then upsert by (csv, external_id). */
export async function importAttendancePunches(
  punches: ParsedPunch[],
  actorId: string,
): Promise<ImportResult> {
  const db = createServiceSupabase();
  const codes = Array.from(new Set(punches.map((p) => p.workerCode).filter(Boolean))) as string[];
  const hrIds = Array.from(new Set(punches.map((p) => p.externalHrId).filter(Boolean))) as string[];
  const byCode = new Map<string, string>();
  const byHrId = new Map<string, string>();
  if (codes.length > 0) {
    const { data, error } = await db.from("workers").select("id,worker_code").in("worker_code", codes);
    if (error) throw new Error("WORKER_LOOKUP_FAILED");
    for (const w of data ?? []) byCode.set(w.worker_code as string, w.id as string);
  }
  if (hrIds.length > 0) {
    const { data, error } = await db.from("workers").select("id,external_hr_id").in("external_hr_id", hrIds);
    if (error) throw new Error("WORKER_LOOKUP_FAILED");
    for (const w of data ?? []) byHrId.set(w.external_hr_id as string, w.id as string);
  }

  const batch = `csv:${new Date().toISOString()}`;
  const rows: AttendanceInsertRow[] = [];
  const unknownWorkers: ImportResult["unknownWorkers"] = [];
  for (const punch of punches) {
    const workerId =
      (punch.externalHrId && byHrId.get(punch.externalHrId)) ||
      (punch.workerCode && byCode.get(punch.workerCode)) ||
      null;
    if (!workerId) {
      unknownWorkers.push({ line: punch.line, worker: punch.externalHrId ?? punch.workerCode ?? "" });
      continue;
    }
    rows.push({
      worker_id: workerId,
      work_date: punch.workDate,
      clock_in_at: punch.clockInAt,
      clock_out_at: punch.clockOutAt,
      source: "csv",
      external_id: punch.externalId,
      location_ok: null,
      import_batch: batch,
    });
  }
  const written = await upsertAttendanceRows(rows, actorId);
  return {
    written,
    unknownWorkers,
    workDates: Array.from(new Set(rows.map((r) => r.work_date))).sort(),
  };
}
