"use client";

import type { SalesMonthInvoiced } from "@/lib/data/sales-kpi";
import { salesFetch, useSalesResource, withQuery } from "@/lib/sales/fetcher";
import { daysFromToday } from "@/lib/sales/format";
import { listActivities, type ActivitySummary } from "@/lib/sales/data/activity";
import { listDormant } from "@/lib/sales/data/clients";
import { listDueFollowUps, type FollowUpItem } from "@/lib/sales/data/followups";
import { listJobs, type JobView } from "@/lib/sales/data/jobs";
import { listQuotes, listTeamQuotes, type QuoteView } from "@/lib/sales/data/quotes";

/**
 * Data for היום (spec §4.2, §4.3). Every block loads on its own (a failing block shows its own inline error and
 * the rest renders). All reads go through lib/sales/data/*, except "חשבוניות החודש" (GET kpi, contract §5.5),
 * which has no shared adapter and gets a package-local one here.
 */

/* ---------- Pure helpers (unit-tested) ---------- */

export type QueueItem = { kind: "followup"; item: FollowUpItem } | { kind: "quote"; item: QuoteView };

/** A quote counts as waiting in the queue after 2 days without an answer (spec §4.2). */
export const QUOTE_STALE_DAYS = 2;

/** Open quotes waiting ≥2 days, oldest first. */
export function staleQuotes(quotes: QuoteView[]): QuoteView[] {
  return quotes
    .filter((quote) => quote.status === "sent" && (quote.is_stale || quote.days_waiting >= QUOTE_STALE_DAYS))
    .sort((a, b) => b.days_waiting - a.days_waiting);
}

/** Queue order: overdue follow-ups (oldest first) → due today → my quotes waiting ≥2 days (oldest first). */
export function buildQueue(followUps: FollowUpItem[], quotes: QuoteView[]): QueueItem[] {
  const byDate = (a: FollowUpItem, b: FollowUpItem) => (a.dueDate ?? "").localeCompare(b.dueDate ?? "");
  const late = followUps.filter((item) => item.due === "late").sort(byDate);
  const today = followUps.filter((item) => item.due === "today").sort(byDate);
  return [
    ...late.map((item) => ({ kind: "followup" as const, item })),
    ...today.map((item) => ({ kind: "followup" as const, item })),
    ...staleQuotes(quotes).map((item) => ({ kind: "quote" as const, item })),
  ];
}

/** Rows the collapsed queue shows before "הצג הכל". */
export const QUEUE_VISIBLE = 8;
/**
 * Rows of the collapsed queue each kind keeps even when overdue follow-ups alone would fill it: due-today
 * follow-ups (the "לחזור היום" KPI scrolls here) and stale quotes (their one-taps stay on screen, spec §4.2 AC).
 * Overdue follow-ups get everything else. A kind that has fewer rows gives its slots back.
 */
export const QUEUE_TODAY_SLOTS = 2;
export const QUEUE_QUOTE_SLOTS = 2;

/**
 * The collapsed queue (expects buildQueue's order): the first `visible` rows to show before "הצג הכל", in kind order
 * overdue → due today → quotes, each kind keeping its reserved slots. The expanded queue is buildQueue's full list,
 * so the kinds stay grouped (no overdue row after a quote).
 */
export function orderQueue(
  items: QueueItem[],
  visible = QUEUE_VISIBLE,
  slots: { today: number; quote: number } = { today: QUEUE_TODAY_SLOTS, quote: QUEUE_QUOTE_SLOTS },
): QueueItem[] {
  if (items.length <= visible) return items;
  const groups = [
    items.filter((entry) => entry.kind === "followup" && entry.item.due !== "today"),
    items.filter((entry) => entry.kind === "followup" && entry.item.due === "today"),
    items.filter((entry) => entry.kind === "quote"),
  ];
  const reserved = [0, slots.today, slots.quote];
  const take = groups.map((group, index) => Math.min(group.length, reserved[index]));
  let left = visible - take.reduce((sum, n) => sum + n, 0);
  groups.forEach((group, index) => {
    const extra = Math.min(group.length - take[index], left);
    take[index] += extra;
    left -= extra;
  });
  return groups.flatMap((group, index) => group.slice(0, take[index]));
}

/** Open jobs that are late or due today: late first (oldest due date first), then today. */
export function lateOrTodayJobs(rows: JobView[]): JobView[] {
  const dueOf = (job: JobView) => job.due_date ?? job.due_at ?? "";
  return rows
    .filter((job) => job.due === "late" || job.due === "today")
    .sort((a, b) => (a.due === b.due ? dueOf(a).localeCompare(dueOf(b)) : a.due === "late" ? -1 : 1));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type LoggerCount = { id: string | null; name: string; count: number };

/**
 * Per-logger counts from an activity summary, most first. `id` is null when the summary had no sales user id
 * (the name is then shown without a link). `exclude` drops one user (the viewer).
 */
export function loggerCounts(summary: ActivitySummary | undefined, exclude?: string | null): LoggerCount[] {
  if (!summary) return [];
  return Object.entries(summary.byLogger)
    .map(([key, value]) => ({ id: UUID.test(key) ? key : null, name: value.name, count: value.count }))
    .filter((entry) => entry.count > 0 && (!exclude || entry.id !== exclude))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "he"));
}

/** "/sales/activity?scope=team&period=today&logger=…" with a stable parameter order. */
export function activityHref(params: Record<string, string | null | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) query.set(key, value);
  const text = query.toString();
  return text ? `/sales/activity?${text}` : "/sales/activity";
}

/** True when the newest activity is within the last 30 Israel days (manager recent-chips gate, spec §4.3). */
export function loggedWithin30Days(at: string | null | undefined) {
  const diff = daysFromToday(at);
  return diff !== null && diff >= -29;
}

/* ---------- Package-local adapter: GET /api/sales/kpi ---------- */

export type MonthInvoiced = SalesMonthInvoiced;

export function getMonthInvoiced(signal?: AbortSignal): Promise<MonthInvoiced> {
  return salesFetch<MonthInvoiced>(withQuery("/api/sales/kpi", { scope: "personal" }), { signal });
}

/* ---------- Resources (one key + loader each; shared by the hooks and the nav prefetch) ---------- */

type Resource<T> = readonly [key: string, loader: (signal: AbortSignal) => Promise<T>];
const resource = <T,>(key: string, loader: (signal: AbortSignal) => Promise<T>): Resource<T> => [key, loader] as const;

export const TODAY = {
  followUpsMine: resource("today:followups:mine", (signal) => listDueFollowUps({ signal })),
  quotesMine: resource("today:quotes:mine", (signal) => listQuotes({}, signal)),
  jobs: (scope: "mine" | "all") => resource(`today:jobs:${scope}`, (signal) => listJobs({ open: true, scope, limit: 200 }, signal)),
  recentMine: resource("today:activity:mine:recent", (signal) => listActivities({ scope: "mine", pageSize: 5, summary: false, projection: "recent" }, signal)),
  weekMine: resource("today:activity:mine:week", (signal) => listActivities({ scope: "mine", period: "week", pageSize: 1, projection: "totals" }, signal)),
  kpiPersonal: resource("today:kpi:personal", (signal) => getMonthInvoiced(signal)),
  dormantAttention: resource("today:dormant:attention", (signal) => listDormant({ bucket: "attention", limit: 1 }, signal)),
  // pageSize 200: if an older server answers without a summary, the counts come from today's rows.
  teamToday: resource("today:activity:team:today", (signal) => listActivities({ scope: "team", period: "today", pageSize: 200, projection: "totals" }, signal)),
  teamRecent: resource("today:activity:team:recent", (signal) => listActivities({ scope: "team", pageSize: 5, summary: false, projection: "recent" }, signal)),
  teamOverdue: resource("today:activity:team:overdue", (signal) => listActivities({ scope: "team", due: "late", pageSize: 1, projection: "totals" }, signal)),
  teamQuotes: resource("today:quotes:team", (signal) => listTeamQuotes(signal)),
};

/** What היום loads on open, per view (manager-today.tsx / rep-today.tsx), for the nav prefetch. */
export function todayResources(isManager: boolean): Array<Resource<unknown>> {
  return isManager
    ? [TODAY.teamToday, TODAY.recentMine, TODAY.followUpsMine, TODAY.quotesMine, TODAY.teamQuotes, TODAY.teamOverdue, TODAY.jobs("all"), TODAY.teamRecent]
    : [TODAY.followUpsMine, TODAY.quotesMine, TODAY.jobs("mine"), TODAY.recentMine, TODAY.weekMine, TODAY.kpiPersonal];
}

/* ---------- Hooks ---------- */

/** The viewer's own overdue + due-today follow-ups. */
export function useMyFollowUps() {
  return useSalesResource(...TODAY.followUpsMine);
}

/** The viewer's own quotes (a manager without clientRef also gets only their own, contract §6). */
export function useMyQuotes() {
  return useSalesResource(...TODAY.quotesMine);
}

/** Open jobs, late or due today. Reps: own customers; managers: all customers. Newest 200 received (server order). */
export function useLateJobs(scope: "mine" | "all") {
  const resource = useSalesResource(...TODAY.jobs(scope));
  const rows = resource.data ? lateOrTodayJobs(resource.data.rows) : [];
  const lateCount = rows.filter((job) => job.due === "late").length;
  return { ...resource, rows, lateCount, truncated: resource.data?.truncated ?? false };
}

/** My last 5 activities (also tells whether a manager logged anything recently). */
export function useMyRecentActivity() {
  return useSalesResource(...TODAY.recentMine);
}

/** How many reports I logged in the last 7 days. */
export function useMyWeekCount() {
  return useSalesResource(...TODAY.weekMine);
}

/** "חשבוניות החודש (הלקוחות שלך)". */
export function useMonthInvoiced(enabled = true) {
  return useSalesResource(enabled ? TODAY.kpiPersonal[0] : null, TODAY.kpiPersonal[1]);
}

/** Count for the empty-queue link "{n} לקוחות בלי קשר מעל 3 חודשים". Loaded only when the queue is empty. */
export function useAttentionCount(enabled: boolean) {
  return useSalesResource(enabled ? TODAY.dormantAttention[0] : null, TODAY.dormantAttention[1]);
}

/** Team today: server summary (byOutcome, byLogger) for "הצוות היום" and the per-rep one-liner. */
export function useTeamToday() {
  return useSalesResource(...TODAY.teamToday);
}

/** "הפעילות האחרונה בצוות": the team's newest 5 activities. */
export function useTeamRecentActivity() {
  return useSalesResource(...TODAY.teamRecent);
}

/** Overdue follow-ups per rep, counted with exactly the filter the "הצג" link opens (status=follow_up&due=overdue). */
export function useTeamOverdue() {
  return useSalesResource(...TODAY.teamOverdue);
}

/** Every rep's stale quotes (managers). */
export function useTeamQuotes() {
  return useSalesResource(...TODAY.teamQuotes);
}
