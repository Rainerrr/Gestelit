import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Release start date (plan 2.2 / P3).
 *
 * `jobs.release_at` NULL means "released now". A job with a release date is visible to
 * workers from the start of that day, Israel time, and invisible before. Admin screens keep
 * seeing scheduled jobs. The database applies the same rule in `public.job_is_released()`;
 * keep the two in step.
 */
export const RELEASE_TIME_ZONE = "Asia/Jerusalem";

export class JobNotReleasedError extends Error {
  readonly code = "JOB_NOT_RELEASED";
  constructor(readonly releaseAt: string | null = null) {
    super("JOB_NOT_RELEASED");
  }
}

const zonedParts = (date: Date) => {
  const values = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: RELEASE_TIME_ZONE,
      hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    }).formatToParts(date).filter((part) => part.type !== "literal").map((part) => [part.type, Number(part.value)]),
  ) as Record<"year" | "month" | "day" | "hour" | "minute" | "second", number>;
  return values;
};

/** Offset of Israel time from UTC at `date`, in milliseconds (+2h or +3h). */
const zoneOffsetMs = (date: Date) => {
  const p = zonedParts(date);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(date.getTime() / 1000) * 1000;
};

/** UTC instant of Israel-local midnight for a calendar date. */
export function israelMidnight(year: number, month: number, day: number): Date {
  const guess = Date.UTC(year, month - 1, day);
  let instant = guess - zoneOffsetMs(new Date(guess));
  instant = guess - zoneOffsetMs(new Date(instant));
  return new Date(instant);
}

/** "YYYY-MM-DD" (a calendar day in Israel) → the instant that day starts. */
export function releaseDateToInstant(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) throw new Error("INVALID_RELEASE_DATE");
  const date = israelMidnight(Number(match[1]), Number(match[2]), Number(match[3]));
  if (Number.isNaN(date.getTime())) throw new Error("INVALID_RELEASE_DATE");
  return date.toISOString();
}

/** Israel calendar day of an instant, as "YYYY-MM-DD". */
export function instantToReleaseDate(instant: string | Date): string {
  const p = zonedParts(typeof instant === "string" ? new Date(instant) : instant);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/**
 * Admin input "YYYY-MM-DD" → value for jobs.release_at.
 * Empty, today or a past day mean "release now" and return null; a future day returns
 * that day's Israel midnight. Throws INVALID_RELEASE_DATE for anything else.
 */
export function normalizeReleaseDate(input: string | null | undefined, now: Date = new Date()): string | null {
  if (input === null || input === undefined || input.trim() === "") return null;
  const instant = releaseDateToInstant(input);
  return isJobReleased(instant, now) ? null : instant;
}

/** Start of tomorrow in Israel. Anything released before it is visible today. */
export function releaseCutoff(now: Date = new Date()): Date {
  const p = zonedParts(now);
  return israelMidnight(p.year, p.month, p.day + 1);
}

export function isJobReleased(releaseAt: string | null | undefined, now: Date = new Date()): boolean {
  if (!releaseAt) return true;
  const at = new Date(releaseAt).getTime();
  if (Number.isNaN(at)) return true;
  return at < releaseCutoff(now).getTime();
}

/** A job is "scheduled" when it has a release date that has not started yet. */
export function isJobScheduled(releaseAt: string | null | undefined, now: Date = new Date()): boolean {
  return !isJobReleased(releaseAt, now);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnySupabase = SupabaseClient<any, any, any>;

/**
 * Ids of jobs that are still scheduled (hidden from workers). This set is small: only jobs
 * released with a future date. Station-wide worker queries drop rows whose job is in it.
 */
export async function fetchScheduledJobIds(supabase: AnySupabase, now: Date = new Date()): Promise<Set<string>> {
  const { data, error } = await supabase
    .from("jobs")
    .select("id")
    .gte("release_at", releaseCutoff(now).toISOString());
  if (error) throw new Error(`Failed to fetch scheduled jobs: ${error.message}`);
  return new Set((data ?? []).map((row: { id: string }) => row.id));
}

/** Release state of one job. A missing job counts as released (callers handle not-found). */
export async function fetchJobReleaseState(
  supabase: AnySupabase,
  jobId: string,
  now: Date = new Date(),
): Promise<{ released: boolean; releaseAt: string | null }> {
  const { data, error } = await supabase
    .from("jobs")
    .select("id, release_at")
    .eq("id", jobId)
    .maybeSingle();
  if (error) throw new Error(`Failed to fetch job release date: ${error.message}`);
  const releaseAt = (data as { release_at?: string | null } | null)?.release_at ?? null;
  return { released: isJobReleased(releaseAt, now), releaseAt };
}

/** Throws JobNotReleasedError when a worker path tries to use a scheduled job. */
export async function assertJobReleased(supabase: AnySupabase, jobId: string, now: Date = new Date()): Promise<void> {
  const state = await fetchJobReleaseState(supabase, jobId, now);
  if (!state.released) throw new JobNotReleasedError(state.releaseAt);
}

export type ScheduledJob = {
  id: string;
  job_number: string;
  customer_name: string | null;
  description: string | null;
  release_at: string;
};

/** Jobs released with a date that has not started, soonest first (admin overview). */
export async function fetchScheduledJobs(supabase: AnySupabase, now: Date = new Date()): Promise<ScheduledJob[]> {
  const { data, error } = await supabase
    .from("jobs")
    .select("id, job_number, customer_name, description, release_at")
    .gte("release_at", releaseCutoff(now).toISOString())
    .order("release_at", { ascending: true });
  if (error) throw new Error(`Failed to fetch scheduled jobs: ${error.message}`);
  return (data ?? []) as ScheduledJob[];
}

/** Drop rows whose job is still scheduled. `jobIdOf` reads the job id from a row. */
export function withoutScheduledJobs<T>(rows: T[], scheduled: Set<string>, jobIdOf: (row: T) => string | null | undefined): T[] {
  if (scheduled.size === 0) return rows;
  return rows.filter((row) => {
    const jobId = jobIdOf(row);
    return !jobId || !scheduled.has(jobId);
  });
}
