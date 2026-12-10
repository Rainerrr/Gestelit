import type { SalesTeamRepSummary } from "@/lib/data/sales-team-summary";
import { salesFetch, withQuery } from "@/lib/sales/fetcher";
import { periodParams } from "@/lib/sales/data/activity";
import type { Period } from "@/lib/sales/labels";

/**
 * Team aggregates per rep (contract §5.9, GET /api/sales/team/summary; managers only, reps get 403).
 * Added at integration so P5's use-team-data.ts reads the §9 endpoint through one typed call. The period
 * chips map like the activity list (רבעון = custom range from the quarter start).
 */

export type TeamRepSummary = SalesTeamRepSummary;

export type TeamSummary = {
  period: { preset: string; fromDate: string; toDate: string; from: string; to: string };
  /** Israel day the server counted "overdue" against. */
  today: string;
  /** Most activities first; active reps/managers appear even with zeros. */
  reps: TeamRepSummary[];
  /** sales_user_id null, name "סה״כ"; quotes.win_rate recomputed from the sums. */
  totals: TeamRepSummary;
  /** false when a source passed 20,000 rows (show a footnote). */
  complete: boolean;
  /** Quotes cover the last N days (180), not the period. */
  quotesWindowDays: number | null;
  coverage: { activities: "gestelit_only"; invoices: "bina_invoice_date" | "unavailable"; profitability: "unavailable" };
};

export async function getTeamSummary(
  params: { period?: Period | null; from?: string | null; to?: string | null } = {},
  signal?: AbortSignal,
): Promise<TeamSummary> {
  return salesFetch<TeamSummary>(withQuery("/api/sales/team/summary", periodParams(params.period ?? "week", params.from, params.to)), { signal });
}

export const teamSummaryKey = (params: { period?: Period | null; from?: string | null; to?: string | null }) =>
  `team-summary:${JSON.stringify(periodParams(params.period ?? "week", params.from, params.to))}`;
