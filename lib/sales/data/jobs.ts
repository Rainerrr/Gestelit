import type { SalesJobsResponse } from "@/lib/api/sales-work";
import { salesFetch, withQuery } from "@/lib/sales/fetcher";
import type { SalesJobRow } from "@/lib/sales/floor-state";
import { israelDate } from "@/lib/sales/dates";
import { dayKey } from "@/lib/sales/format";
import type { Due } from "@/lib/sales/labels";

/**
 * Jobs adapter ("איפה העבודה?", contract §5.6). Same request as fetchSalesJobsApi, sent through salesFetch so
 * errors are typed and a 401 goes to sign-in.
 */

export type JobView = SalesJobRow & { due: Due | null };

export type JobScope = "all" | "mine" | "team" | "personal";

/** late / today / upcoming from the server flags, falling back to the due date (Israel day). */
export function classifyDue(job: Pick<SalesJobRow, "is_late" | "is_due_today" | "due_date" | "due_at" | "is_open">): Due | null {
  if (job.is_open === false) return null;
  if (job.is_late) return "late";
  if (job.is_due_today) return "today";
  const due = job.due_date || (job.due_at ? dayKey(job.due_at) : null);
  if (!due) return null;
  const today = israelDate();
  if (due < today) return "late";
  if (due === today) return "today";
  return "upcoming";
}

export type JobList = { rows: JobView[]; truncated: boolean; canViewTeam: boolean; scope: "personal" | "team" };

export async function listJobs(
  params: { q?: string | null; customerCode?: number | null; open?: boolean; scope?: JobScope | null; limit?: number } = {},
  signal?: AbortSignal,
): Promise<JobList> {
  const scope = params.scope === "all" || params.scope === "team" ? "team" : params.scope ? "personal" : undefined;
  const json = await salesFetch<SalesJobsResponse>(withQuery("/api/sales/jobs", {
    q: params.q?.trim() || undefined,
    customerCode: params.customerCode ?? undefined,
    open: params.open === false ? 0 : undefined,
    scope,
    limit: params.limit,
  }), { signal });
  return {
    rows: (json.rows ?? []).map((row) => ({ ...row, due: classifyDue(row) })),
    truncated: Boolean(json.truncated),
    canViewTeam: Boolean(json.canViewTeam),
    scope: json.scope === "team" ? "team" : "personal",
  };
}
