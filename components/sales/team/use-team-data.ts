"use client";

import { salesFetch, salesFetchBlob, SalesApiError, useSalesResource, withQuery } from "@/lib/sales/fetcher";
import { activityExportUrl, listActivities, periodBounds } from "@/lib/sales/data/activity";
import { getTeamSummary, teamSummaryKey, type TeamRepSummary } from "@/lib/sales/data/team";
import { listTeamQuotes } from "@/lib/sales/data/quotes";
import { TEAM_PERIOD_PRESETS, type Period } from "@/lib/sales/labels";
import type { FilterSchema } from "@/lib/sales/url-state";

/**
 * Team page data (spec §4.8, package P5). One normalised shape for the KPI strip, the rep table and the phone rows:
 * - primary source: GET /api/sales/team/summary (contract §5.9) through lib/sales/data/team;
 * - fallback for an older server without that route (404/405): the activity list summary with scope=team
 *   (`summary.byLogger`), so activities and channels still show; outcome, overdue, quote, contact and invoice
 *   columns are then hidden (null = column not rendered).
 * Also: team stale quotes, the lazy customer ranking (GET business?kind=ranking, package-local adapter),
 * cell links into /sales/activity, and the Excel export.
 */

/* ---------- URL ---------- */

export const TEAM_FILTER_SCHEMA = {
  period: { kind: "enum", values: TEAM_PERIOD_PRESETS, default: "week" },
  from: { kind: "string" },
  to: { kind: "string" },
} as const satisfies FilterSchema;

export type TeamPeriod = { period: Period; from?: string | null; to?: string | null };

/* ---------- Normalised model ---------- */

export type CurrencyAmount = { currency: string; amount: number; count: number };

export type TeamRep = {
  /** sales user id; null for the totals row or a name-only fallback row (no links then). */
  id: string | null;
  name: string;
  /** The totals row ("סה״כ"): links carry no logger. */
  total?: boolean;
  activities: number;
  call: number;
  meeting: number;
  email: number;
  /** null when per-rep outcomes are unavailable. */
  meeting_set: number | null;
  quote_sent: number | null;
  won: number | null;
  lost: number | null;
  /** Open follow-ups past their date, now (not the period). */
  overdue: number | null;
  /** Percent (0–100) of the period's closed outcomes: won / (won + lost); null = nothing closed in the period. */
  winRate: number | null;
  /** BINA invoices in the period, per currency; null = unavailable. */
  invoiced: CurrencyAmount[] | null;
  /** Customers the rep owns that had no contact this calendar month; null = unavailable. */
  notContactedThisMonth: number | null;
  ownedCustomers: number | null;
};

export type TeamColumns = {
  outcomes: boolean;
  overdue: boolean;
  winRate: boolean;
  invoiced: boolean;
  contact: boolean;
};

export type TeamData = {
  reps: TeamRep[];
  totals: TeamRep;
  columns: TeamColumns;
  /** false when a source passed its row cap (footnote). */
  complete: boolean;
  /** Rows the numbers were counted from when incomplete (footnote "מחושב מ-{n} דיווחים"). */
  countedFrom: number | null;
  source: "summary" | "activities";
};

/**
 * Win % for the period from the same row's נסגרו / לא נסגרו counts, so the column never contradicts them. The
 * quote-based `quotes.win_rate` of the summary is all-time (180 days) and ignores the period chip, so it is not used.
 */
export function periodWinRate(won: number | null, lost: number | null): number | null {
  if (won === null || lost === null) return null;
  const closed = won + lost;
  return closed > 0 ? (won / closed) * 100 : null;
}

const toAmounts = (rows: TeamRepSummary["invoiced"]): CurrencyAmount[] | null =>
  rows ? rows.map((row) => ({ currency: row.currency || "ILS", amount: Number(row.total_amount ?? 0), count: row.invoice_count })) : null;

function fromSummaryRep(rep: TeamRepSummary, id: string | null): TeamRep {
  const won = rep.by_outcome?.won ?? 0;
  const lost = rep.by_outcome?.lost ?? 0;
  return {
    id,
    name: rep.name,
    activities: rep.activities,
    call: rep.by_type?.call ?? 0,
    meeting: rep.by_type?.meeting ?? 0,
    email: rep.by_type?.email ?? 0,
    meeting_set: rep.by_outcome?.meeting_set ?? 0,
    quote_sent: rep.by_outcome?.quote_sent ?? 0,
    won,
    lost,
    overdue: rep.overdue_follow_ups ?? 0,
    winRate: periodWinRate(won, lost),
    invoiced: toAmounts(rep.invoiced),
    notContactedThisMonth: rep.contact?.not_contacted_this_month ?? null,
    ownedCustomers: rep.contact?.customers ?? null,
  };
}

async function loadFromSummary(period: TeamPeriod, signal: AbortSignal): Promise<TeamData> {
  const summary = await getTeamSummary(period, signal);
  const all = [...summary.reps, summary.totals];
  return {
    reps: summary.reps.map((rep) => fromSummaryRep(rep, rep.sales_user_id)),
    totals: { ...fromSummaryRep(summary.totals, null), name: "סה״כ", total: true },
    columns: {
      outcomes: true,
      overdue: true,
      // Derived from the period outcome columns, so it shows whenever they do.
      winRate: true,
      invoiced: summary.totals.invoiced !== null && summary.coverage?.invoices !== "unavailable",
      contact: all.some((rep) => rep.contact !== null),
    },
    complete: summary.complete,
    countedFrom: summary.complete ? null : summary.totals.activities,
    source: "summary",
  };
}

async function loadFromActivities(period: TeamPeriod, signal: AbortSignal): Promise<TeamData> {
  const list = await listActivities({ scope: "team", period: period.period, from: period.from, to: period.to, pageSize: 1 }, signal);
  const { summary } = list;
  const blank = { meeting_set: null, quote_sent: null, won: null, lost: null, overdue: null, winRate: null, invoiced: null, notContactedThisMonth: null, ownedCustomers: null };
  const reps: TeamRep[] = Object.entries(summary.byLogger).map(([key, entry]) => ({
    ...blank,
    // byLogger is keyed by id, or by name when the id is missing (then no link).
    id: entry.name === key ? null : key,
    name: entry.name,
    activities: entry.count,
    call: entry.byType.call ?? 0,
    meeting: entry.byType.meeting ?? 0,
    email: entry.byType.email ?? 0,
  }));
  const totals: TeamRep = {
    ...blank,
    id: null,
    name: "סה״כ",
    total: true,
    activities: summary.total,
    call: summary.byType.call ?? 0,
    meeting: summary.byType.meeting ?? 0,
    email: summary.byType.email ?? 0,
    meeting_set: summary.byOutcome.meeting_set ?? 0,
    quote_sent: summary.byOutcome.quote_sent ?? 0,
    won: summary.byOutcome.won ?? 0,
    lost: summary.byOutcome.lost ?? 0,
  };
  return {
    reps,
    totals,
    columns: { outcomes: false, overdue: false, winRate: false, invoiced: false, contact: false },
    complete: summary.exact,
    countedFrom: summary.exact ? null : summary.total,
    source: "activities",
  };
}

/** Per-rep aggregates for the period. `enabled` is false until the viewer is known to be a manager. */
export function useTeamSummary(period: TeamPeriod, enabled: boolean) {
  return useSalesResource<TeamData>(enabled ? `p5:${teamSummaryKey(period)}` : null, async (signal) => {
    try {
      return await loadFromSummary(period, signal);
    } catch (error) {
      if (error instanceof SalesApiError && (error.status === 404 || error.status === 405)) return loadFromActivities(period, signal);
      throw error;
    }
  });
}

export function useTeamQuotes(enabled: boolean) {
  return useSalesResource(enabled ? "p5:team-quotes" : null, (signal) => listTeamQuotes(signal));
}

/* ---------- Customer ranking (package-local adapter over GET /api/sales/business?kind=ranking) ---------- */

export type RankingRow = { key: string; name: string; code: number | null; currency: string; amount: number; count: number };
export type Ranking = { rows: RankingRow[]; truncated: boolean };

export async function listCustomerRanking(period: TeamPeriod, signal?: AbortSignal): Promise<Ranking> {
  const bounds = periodBounds(period.period, period.from, period.to);
  const json = await salesFetch<{ rows?: Record<string, unknown>[]; outputTruncated?: boolean }>(
    withQuery("/api/sales/business", { kind: "ranking", scope: "team", from: bounds?.from, to: bounds?.to }),
    { signal },
  );
  const rows = (json.rows ?? []).map((row, index) => {
    const code = row.customer_code === null || row.customer_code === undefined || row.customer_code === "" ? null : Number(row.customer_code);
    const currency = typeof row.currency === "string" && row.currency ? row.currency : "ILS";
    return {
      key: `${code ?? row.customer_name ?? index}:${currency}`,
      name: typeof row.customer_name === "string" && row.customer_name ? row.customer_name : "—",
      code: code !== null && Number.isFinite(code) ? code : null,
      currency,
      amount: Number(row.m0 ?? row.sum_total_amount ?? 0) || 0,
      count: Number(row.m1 ?? row.count ?? 0) || 0,
    };
  });
  return { rows, truncated: Boolean(json.outputTruncated) };
}

export function useCustomerRanking(period: TeamPeriod, enabled: boolean) {
  const bounds = periodBounds(period.period, period.from, period.to);
  return useSalesResource<Ranking>(enabled ? `p5:ranking:${bounds?.from ?? ""}:${bounds?.to ?? ""}` : null, (signal) => listCustomerRanking(period, signal));
}

/* ---------- Links ---------- */

export type MetricKey =
  | "activities" | "call" | "meeting" | "email" | "meeting_set" | "quote_sent" | "won" | "lost" | "overdue";

/** Filters each number cell adds to the rep's activity link (spec §4.8 "Cell links"). */
const METRIC_FILTERS: Record<MetricKey, Record<string, string>> = {
  activities: {},
  call: { type: "call" },
  meeting: { type: "meeting" },
  email: { type: "email" },
  meeting_set: { outcome: "meeting_set" },
  quote_sent: { outcome: "quote_sent" },
  won: { outcome: "won" },
  lost: { outcome: "lost" },
  // due=overdue alone: the server applies the open follow-up statuses (new/open/follow_up), the same set the team
  // summary counts. An extra status=follow_up would drop new/open rows and land on a smaller number.
  overdue: { due: "overdue" },
};

/**
 * `/sales/activity?scope=team&logger={id}&period={same}[&type|outcome|due…]`.
 * רבעון is sent as an explicit range (period=custom&from&to) so the activity page shows the same rows whether or not
 * it offers a quarter chip. "באיחור" carries no period: the count is open follow-ups past their date now.
 */
export function activityHref(period: TeamPeriod, repId: string | null, metric: MetricKey = "activities") {
  const query = new URLSearchParams({ scope: "team" });
  if (repId) query.set("logger", repId);
  if (metric !== "overdue") {
    if (period.period === "quarter" || period.period === "custom") {
      const bounds = periodBounds(period.period, period.from, period.to);
      if (bounds) {
        query.set("period", "custom");
        query.set("from", bounds.from);
        query.set("to", bounds.to);
      }
    } else {
      query.set("period", period.period);
    }
  }
  for (const [key, value] of Object.entries(METRIC_FILTERS[metric])) query.set(key, value);
  return `/sales/activity?${query.toString()}`;
}

/** Customers without contact this month for one owner: same count as `not_contacted_this_month` (contract §5.3). */
export const dormantHref = (ownerId: string) =>
  `/sales/clients?${new URLSearchParams({ view: "dormant", bucket: "month", owner: ownerId }).toString()}`;

/* ---------- Export ---------- */

/** Team Excel for the period (contract §4.6 `GET export?scope=team`, period presets understood by the server). */
export async function downloadTeamExport(period: TeamPeriod) {
  const { blob, filename } = await salesFetchBlob(activityExportUrl({ scope: "team", period: period.period, from: period.from, to: period.to }));
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename ?? `gestelit-team-${new Date().toISOString().slice(0, 10)}.xlsx`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------- Formatting helpers shared by the table, phone rows and KPIs ---------- */

/** Primary invoiced amount (ILS first, else the largest) plus the other currencies. */
export function splitInvoiced(rows: CurrencyAmount[] | null) {
  if (!rows || rows.length === 0) return null;
  const sorted = [...rows].sort((a, b) => (a.currency === "ILS" ? -1 : b.currency === "ILS" ? 1 : b.amount - a.amount));
  return { primary: sorted[0], others: sorted.slice(1) };
}

/** Sort value of a rep for a column key. */
export function sortValue(rep: TeamRep, key: string): number | string {
  switch (key) {
    case "name": return rep.name;
    case "invoiced": return splitInvoiced(rep.invoiced)?.primary.amount ?? -1;
    case "winRate": return rep.winRate ?? -1;
    case "breakdown": return rep.call + rep.meeting + rep.email;
    default: {
      const value = rep[key as keyof TeamRep];
      return typeof value === "number" ? value : -1;
    }
  }
}
