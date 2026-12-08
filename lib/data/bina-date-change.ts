import { createServiceSupabase } from "@/lib/supabase/client";

/**
 * BINA due-date changes after release (plan 2.3 / P4, decision Q3 default: FLAG, never apply).
 *
 * A released job copies the BINA due date once. When BINA later moves the date the job keeps
 * its own date, and the admin sees "תאריך עודכן ב-BINA" until they either take the BINA date
 * (the job date changes) or keep the job date (the BINA date seen is stored as acknowledged).
 * A further, different BINA change flags again.
 */
export type BinaDueDateRow = {
  job_id: string;
  job_due_date: string | null;
  bina_due_date: string | null;
  bina_due_acknowledged_date: string | null;
  bina_synced_at?: string | null;
};

export type BinaDueDateChange = {
  jobId: string;
  jobDueDate: string | null;
  binaDueDate: string;
  binaSyncedAt: string | null;
};

const day = (value: string | null | undefined) => (value ? value.slice(0, 10) : null);

/** Returns the change to flag, or null when the job and BINA agree (or it was acknowledged). */
export function binaDueDateChange(row: BinaDueDateRow): BinaDueDateChange | null {
  const bina = day(row.bina_due_date);
  if (!bina) return null; // BINA without a date tells us nothing about a move.
  if (bina === day(row.job_due_date)) return null;
  if (bina === day(row.bina_due_acknowledged_date)) return null;
  return {
    jobId: row.job_id,
    jobDueDate: day(row.job_due_date),
    binaDueDate: bina,
    binaSyncedAt: row.bina_synced_at ?? null,
  };
}

/** Flagged changes for BINA-linked jobs, keyed by job id. */
export async function fetchBinaDueDateChanges(jobIds?: string[]): Promise<Map<string, BinaDueDateChange>> {
  const supabase = createServiceSupabase();
  let query = supabase
    .from("job_bina_due_dates")
    .select("job_id, job_due_date, bina_due_date, bina_due_acknowledged_date, bina_synced_at");
  if (jobIds) {
    if (jobIds.length === 0) return new Map();
    query = query.in("job_id", jobIds);
  }
  const { data, error } = await query;
  if (error) throw new Error(`Failed to fetch BINA due dates: ${error.message}`);
  const changes = new Map<string, BinaDueDateChange>();
  for (const row of (data ?? []) as BinaDueDateRow[]) {
    const change = binaDueDateChange(row);
    if (change) changes.set(change.jobId, change);
  }
  return changes;
}
