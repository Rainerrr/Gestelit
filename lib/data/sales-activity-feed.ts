import { createServiceSupabase } from "@/lib/supabase/client";
import { buildHeSearchTerms, heKeyOr, heNotPlainOr, hePlainOr, heTieredSearch, type HeSearchSpec, type HeTier } from "@/lib/search/hebrew";
import {
  isSalesEventType,
  isSalesStatus,
  normalizeSalesText,
  SALES_EVENT_TYPES,
  SALES_STATUSES,
  type SalesEventType,
  type SalesSource,
  type SalesStatus,
} from "@/lib/data/sales-log-utils";
import {
  attachSalesAttachments,
  fetchSalesContactReasons,
  fetchSalesTouchLabels,
  type SalesActivityAttachment,
  type SalesActivityPeople,
} from "@/lib/data/sales-log";
import type { SalesActivityPeriodRange } from "@/lib/sales/activity-period";
import { isSalesQuickOutcomeId, SALES_QUICK_OUTCOME_IDS, salesActivityOutcome, type SalesQuickOutcomeId } from "@/lib/sales/quick-outcomes";
import { OPEN_FOLLOW_UP_STATUSES } from "@/lib/sales/followup-reminders";
import { israelDate } from "@/lib/sales/dates";

/**
 * Activity report (A4), one paged list for every sales screen:
 * - "mine": entries the viewer logged, on any customer;
 * - "my_customers": every entry on customers the viewer manages, whoever logged it;
 * - "team": every entry (sales_team_view only).
 */
export const SALES_ACTIVITY_SCOPES = ["mine", "my_customers", "team"] as const;
export type SalesActivityScope = (typeof SALES_ACTIVITY_SCOPES)[number];

export const SALES_ACTIVITY_SORTS = ["newest", "oldest", "callback"] as const;
export type SalesActivitySort = (typeof SALES_ACTIVITY_SORTS)[number];

export const SALES_ACTIVITY_FEED_MAX_LIMIT = 200;
const DEFAULT_LIMIT = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Callback-date filter: open follow-ups (new/open/follow_up) whose date is before / on / after today (Israel). */
export const SALES_ACTIVITY_DUE = ["overdue", "today", "upcoming"] as const;
export type SalesActivityDue = (typeof SALES_ACTIVITY_DUE)[number];

/** Rows read to build the summary; above this the summary covers the newest rows only (complete: false). */
export const SALES_ACTIVITY_SUMMARY_MAX_ROWS = 20000;
const SUMMARY_PAGE = 1000;

export type SalesActivityOutcomeKey = SalesQuickOutcomeId | "none";

/** KPI numbers for the whole filtered set (every page, not just the one returned). Counts only, never money. */
export type SalesActivitySummary = {
  total: number;
  byType: Record<SalesEventType, number>;
  byStatus: Record<SalesStatus, number>;
  byOutcome: Record<SalesActivityOutcomeKey, number>;
  byLogger: Array<{ id: string | null; name: string; count: number; byType: Record<SalesEventType, number> }>;
  /** false when the set had more than SALES_ACTIVITY_SUMMARY_MAX_ROWS rows. */
  complete: boolean;
};

export function isSalesActivityScope(value: unknown): value is SalesActivityScope {
  return typeof value === "string" && (SALES_ACTIVITY_SCOPES as readonly string[]).includes(value);
}

export function isSalesActivitySort(value: unknown): value is SalesActivitySort {
  return typeof value === "string" && (SALES_ACTIVITY_SORTS as readonly string[]).includes(value);
}

export type SalesActivityFeedRow = SalesActivityPeople & {
  id: string;
  event_at: string;
  event_type: SalesEventType;
  status: SalesStatus;
  /**
   * Quick-report outcome the row counts under (salesActivityOutcome): won / lost from the status, otherwise the
   * preset id stored in metadata.quickOutcome; null when neither. The UI shows it instead of the status pill.
   */
  outcome: SalesQuickOutcomeId | null;
  client_ref: string;
  customer_code: number | null;
  local_client_id: string | null;
  customer_name: string;
  customer_group: string | null;
  contact_person: string | null;
  contact_occurred: boolean | null;
  contact_reason: string | null;
  /** Full note, never truncated. */
  raw_note: string;
  ai_summary: string | null;
  /** "צעד הבא". */
  ai_next_action: string | null;
  /** "מועד חזרה" (YYYY-MM-DD). */
  next_action_date: string | null;
  estimated_revenue: number | null;
  actual_revenue: number | null;
  currency: string;
  source: SalesSource;
  is_own_customer: boolean;
  /** Only the logger may PATCH /api/sales/activity/{id}. */
  can_edit: boolean;
  created_at: string;
  updated_at: string;
  attachments: SalesActivityAttachment[];
};

export type SalesActivityFeedParams = {
  /** Today cards either use summary counts only or five recent rows without profile fields. */
  projection?: "totals" | "recent";
  scope: SalesActivityScope;
  clientRef?: string | null;
  /** Legacy free-text customer filter (name or code); clientRef is the exact one. */
  client?: string | null;
  search?: string | null;
  period?: SalesActivityPeriodRange | null;
  /** Raw bounds (ISO), used only when no period chip is given. */
  dateFrom?: string | null;
  dateTo?: string | null;
  status?: string | null;
  eventType?: string | null;
  /** One uuid or several, comma-separated (the filter sheet's multi-select). */
  loggerId?: string | null;
  ownerId?: string | null;
  /** Quick-report outcome key (see salesActivityOutcome). */
  outcome?: string | null;
  due?: string | null;
  sort?: SalesActivitySort | null;
  /** Build summary for the filtered set (default true). */
  summary?: boolean;
  limit?: number | null;
  offset?: number | null;
};

const FEED_COLUMNS = [
  "id", "sales_user_id", "event_type", "event_at", "salesperson", "customer_name", "customer_code", "local_client_id",
  "client_ref", "contact_person", "contact_occurred", "raw_note", "ai_summary", "ai_next_action", "next_action_date",
  "estimated_revenue", "actual_revenue", "currency", "status", "source", "customer_group", "account_manager",
  "account_manager_sales_user_id", "created_at", "updated_at",
  // Only the preset id leaves metadata (never the rest of it, e.g. lostReason).
  "quick_outcome:metadata->>quickOutcome",
].join(",");

// Compact cards display a customer link, touch number, time, outcome and logger.
const RECENT_COLUMNS = FEED_COLUMNS.split(",")
  .filter((column) => !["account_manager", "account_manager_sales_user_id", "customer_group"].includes(column))
  .join(",");

type ScopedActivityRow = {
  id: string;
  sales_user_id: string | null;
  event_type: SalesEventType;
  event_at: string;
  salesperson: string;
  customer_name: string;
  customer_code: number | null;
  local_client_id: string | null;
  client_ref: string;
  contact_person: string | null;
  contact_occurred: boolean | null;
  raw_note: string;
  ai_summary: string | null;
  ai_next_action: string | null;
  next_action_date: string | null;
  estimated_revenue: number | null;
  actual_revenue: number | null;
  currency: string;
  status: SalesStatus;
  source: SalesSource;
  customer_group: string | null;
  account_manager: string | null;
  account_manager_sales_user_id: string | null;
  quick_outcome: string | null;
  created_at: string;
  updated_at: string;
};

function likePattern(value?: string | null) {
  const text = normalizeSalesText(value, 120).replace(/[(),]/g, " ").replaceAll("%", "\\%").replaceAll("_", "\\_");
  return text ? `%${text}%` : null;
}

function cleanUuid(value: string | null | undefined) {
  if (!value) return null;
  if (!UUID.test(value)) throw new Error("SALES_ACTIVITY_FILTER_INVALID");
  return value;
}

/**
 * Paged activity list. Throws SALES_FORBIDDEN for "team" without sales_team_view and
 * SALES_ACTIVITY_FILTER_INVALID for a malformed id filter.
 */
function cleanUuidList(value: string | null | undefined) {
  if (!value) return [];
  const ids = [...new Set(value.split(",").map((part) => part.trim()).filter(Boolean))];
  if (ids.length > 50) throw new Error("SALES_ACTIVITY_FILTER_INVALID");
  return ids.map((id) => cleanUuid(id)!);
}

const emptyCounts = <K extends string>(keys: readonly K[]) => Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>;

type SummaryRow = { sales_user_id: string | null; salesperson: string | null; event_type: string; status: string; quick_outcome: string | null };

/** Pure aggregation of summary rows (exported for tests). */
export function summarizeSalesActivityRows(rows: SummaryRow[], total: number): SalesActivitySummary {
  const byType = emptyCounts(SALES_EVENT_TYPES);
  const byStatus = emptyCounts(SALES_STATUSES);
  const byOutcome = emptyCounts<SalesActivityOutcomeKey>([...SALES_QUICK_OUTCOME_IDS, "none"]);
  const loggers = new Map<string, SalesActivitySummary["byLogger"][number]>();
  for (const row of rows) {
    if (isSalesEventType(row.event_type)) byType[row.event_type] += 1;
    if (isSalesStatus(row.status)) byStatus[row.status] += 1;
    byOutcome[salesActivityOutcome(row) ?? "none"] += 1;
    const key = row.sales_user_id ?? `name:${row.salesperson ?? ""}`;
    const logger = loggers.get(key) ?? { id: row.sales_user_id, name: row.salesperson || "לא ידוע", count: 0, byType: emptyCounts(SALES_EVENT_TYPES) };
    logger.count += 1;
    if (isSalesEventType(row.event_type)) logger.byType[row.event_type] += 1;
    loggers.set(key, logger);
  }
  return {
    total,
    byType,
    byStatus,
    byOutcome,
    byLogger: [...loggers.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "he")),
    complete: rows.length >= total,
  };
}

type RangeQuery = PromiseLike<{ data: unknown[] | null; error: { message: string } | null; count?: number | null }> & {
  range(from: number, to: number): RangeQuery;
};

/** Reads every row of one filtered query in pages (the first page gives the count; the rest run in parallel). */
async function readAllPages(make: () => RangeQuery, cap: number) {
  const first = await make().range(0, SUMMARY_PAGE - 1);
  if (first.error) throw new Error(first.error.message);
  const rows = [...((first.data ?? []) as SummaryRow[])];
  const total = typeof first.count === "number" ? first.count : rows.length;
  const pages: Promise<SummaryRow[]>[] = [];
  for (let from = SUMMARY_PAGE; from < Math.min(total, cap); from += SUMMARY_PAGE) {
    pages.push(Promise.resolve(make().range(from, Math.min(from + SUMMARY_PAGE, cap) - 1)).then((page) => {
      if (page.error) throw new Error(page.error.message);
      return (page.data ?? []) as SummaryRow[];
    }));
  }
  for (const page of await Promise.all(pages)) rows.push(...page);
  return { rows, total };
}

const QUICK_OUTCOME_ALIAS = "quick_outcome:metadata->>quickOutcome";
const SUMMARY_COLUMNS = `sales_user_id,salesperson,event_type,status,${QUICK_OUTCOME_ALIAS}`;

export async function fetchSalesActivityFeed(
  viewer: { id: string; canViewTeam: boolean },
  params: SalesActivityFeedParams,
) {
  if (params.scope === "team" && !viewer.canViewTeam) throw new Error("SALES_FORBIDDEN");
  const loggerIds = cleanUuidList(params.loggerId);
  const outcome = params.outcome?.trim() || null;
  if (outcome && !isSalesQuickOutcomeId(outcome)) throw new Error("SALES_ACTIVITY_FILTER_INVALID");
  const due = params.due?.trim() || null;
  if (due && !(SALES_ACTIVITY_DUE as readonly string[]).includes(due)) throw new Error("SALES_ACTIVITY_FILTER_INVALID");
  const today = israelDate();
  const ownerId = params.scope === "team" ? cleanUuid(params.ownerId) : null;
  const clientRef = params.clientRef?.trim() || null;
  if (clientRef && (clientRef.length > 100 || !/^(bina|local|name):/.test(clientRef))) throw new Error("SALES_ACTIVITY_FILTER_INVALID");
  const limitNumber = Number(params.limit ?? DEFAULT_LIMIT);
  const limit = Number.isFinite(limitNumber) ? Math.min(SALES_ACTIVITY_FEED_MAX_LIMIT, Math.max(1, Math.floor(limitNumber))) : DEFAULT_LIMIT;
  const offsetNumber = Number(params.offset ?? 0);
  const offset = Number.isFinite(offsetNumber) ? Math.max(0, Math.floor(offsetNumber)) : 0;
  const sort: SalesActivitySort = params.sort ?? "newest";
  const from = params.period?.from ?? params.dateFrom ?? null;
  const to = params.period?.to ?? params.dateTo ?? null;
  const clientPattern = likePattern(params.client);
  const clientCode = params.client && /^\d+$/.test(params.client.trim()) ? Number(params.client.trim()) : null;
  const supabase = createServiceSupabase();

  // A text search filters on the <column>_search_key computed fields, which PostgREST cannot filter on a function's
  // rows: a search inside one client's history keeps reading the view.
  const perClient = clientRef !== null && !normalizeSalesText(params.search, 120);
  const build = (columns: string = FEED_COLUMNS) => {
    // One client without a text search (the customer page's history, "/sales/activity?client="): the same rows from
    // get_sales_client_activities, which reads only that client's activities and profile instead of joining every
    // client's profile to every activity (perf, Dec 2026). PostgREST filters, orders, pages and counts it alike.
    let query = (perClient
      // PostgREST filters and orders a function's rows only on columns it selects: take every column (the rows are
      // mapped field by field below, so the answer is unchanged) plus the outcome alias both selections use.
      ? supabase.rpc("get_sales_client_activities", { p_client_ref: clientRef }, { count: "exact", get: true }).select(`*,${QUICK_OUTCOME_ALIAS}`)
      : supabase.from("mart_sales_activity_scoped").select(columns, { count: "exact" })) as unknown as ReturnType<ReturnType<typeof supabase.from>["select"]>;
    if (params.scope === "mine") query = query.eq("sales_user_id", viewer.id);
    if (params.scope === "my_customers") query = query.eq("account_manager_sales_user_id", viewer.id);
    if (loggerIds.length === 1 && params.scope !== "mine") query = query.eq("sales_user_id", loggerIds[0]);
    if (loggerIds.length > 1 && params.scope !== "mine") query = query.in("sales_user_id", loggerIds);
    if (outcome === "won" || outcome === "lost") query = query.eq("status", outcome);
    else if (outcome) query = query.eq("metadata->>quickOutcome", outcome).not("status", "in", "(won,lost)");
    if (due) {
      query = query.in("status", [...OPEN_FOLLOW_UP_STATUSES]);
      if (due === "overdue") query = query.lt("next_action_date", today);
      if (due === "today") query = query.eq("next_action_date", today);
      if (due === "upcoming") query = query.gt("next_action_date", today);
    }
    if (ownerId) query = query.eq("account_manager_sales_user_id", ownerId);
    if (clientRef) query = query.eq("client_ref", clientRef);
    if (clientPattern) {
      query = query.or(clientCode == null
        ? `customer_name.ilike.${clientPattern}`
        : `customer_name.ilike.${clientPattern},customer_code.eq.${clientCode}`);
    }
    if (from) query = query.gte("event_at", from);
    if (to) query = query.lte("event_at", to);
    if (params.status && isSalesStatus(params.status)) query = query.eq("status", params.status);
    if (params.eventType && isSalesEventType(params.eventType)) query = query.eq("event_type", params.eventType);
    if (sort === "callback") {
      query = query.order("next_action_date", { ascending: true, nullsFirst: false }).order("event_at", { ascending: false });
    } else {
      query = query.order("event_at", { ascending: sort === "oldest" }).order("created_at", { ascending: sort === "oldest" });
    }
    return query;
  };
  const columns = ["customer_name", "salesperson", "raw_note", "ai_summary", "ai_next_action"];
  const searchText = normalizeSalesText(params.search, 120).replace(/[(),]/g, " ");
  const spec: HeSearchSpec = { pattern: likePattern(params.search), ilike: columns, keyed: columns };
  const terms = searchText ? buildHeSearchTerms(searchText) : null;
  const wantSummary = params.summary !== false;
  // Without search terms the tier is "none" up front, so the summary runs beside the page instead of after it
  // (one Supabase round trip less on the critical path; perf, Dec 2026).
  if (params.projection === "totals" && !terms) {
    // Reuse the exact same authorized filters as the full list. Without any
    // profile fields Postgres can skip the join to the entire client directory.
    const summary = await summarizeFilteredSet(() => build(SUMMARY_COLUMNS), spec, null, null, "none");
    return { rows: [], count: summary.total, limit, offset, scope: params.scope, sort, period: params.period ?? null, summary };
  }
  const compact = params.projection === "recent";
  const page = heTieredSearch<ScopedActivityRow, ReturnType<typeof build>>({
    build: () => build(compact ? RECENT_COLUMNS : FEED_COLUMNS),
    spec,
    terms,
    offset,
    limit,
  });
  const earlySummary = wantSummary && !terms ? summarizeFilteredSet(() => build(SUMMARY_COLUMNS), spec, null, null, "none") : null;
  // Settled later; never an unhandled rejection while the page query runs.
  earlySummary?.catch(() => undefined);
  const enriched = page.then(({ rows }) => {
    const ids = rows.map((row) => row.id);
    return Promise.all([attachSalesAttachments(rows), fetchSalesTouchLabels(ids), fetchSalesContactReasons(ids)]);
  });
  enriched.catch(() => undefined);
  const { count, tier } = await page;
  const summary = !wantSummary ? null : earlySummary ? await earlySummary : await summarizeFilteredSet(() => build(SUMMARY_COLUMNS), spec, terms?.key ?? null, terms?.layoutKey ?? null, tier);
  const [withAttachments, touches, reasons] = await enriched;
  const feed: SalesActivityFeedRow[] = withAttachments.map((row) => ({
    id: row.id,
    event_at: row.event_at,
    event_type: row.event_type,
    status: row.status,
    outcome: salesActivityOutcome(row),
    client_ref: row.client_ref,
    customer_code: row.customer_code,
    local_client_id: row.local_client_id,
    customer_name: row.customer_name,
    customer_group: row.customer_group ?? null,
    contact_person: row.contact_person,
    contact_occurred: row.contact_occurred,
    contact_reason: reasons.get(row.id) ?? null,
    raw_note: row.raw_note,
    ai_summary: row.ai_summary,
    ai_next_action: row.ai_next_action,
    next_action_date: row.next_action_date,
    estimated_revenue: row.estimated_revenue,
    actual_revenue: row.actual_revenue,
    currency: row.currency || "ILS",
    source: row.source,
    logger_sales_user_id: row.sales_user_id,
    logger_name: row.salesperson,
    owner_sales_user_id: row.account_manager_sales_user_id ?? null,
    owner_name: row.account_manager ?? null,
    touch_no: touches.get(row.id)?.touch_no ?? null,
    touch_label: touches.get(row.id)?.touch_label ?? null,
    logged_by_viewer: row.sales_user_id === viewer.id,
    is_own_customer: row.account_manager_sales_user_id === viewer.id,
    can_edit: row.sales_user_id === viewer.id,
    created_at: row.created_at,
    updated_at: row.updated_at,
    attachments: row.attachments,
  }));
  return {
    rows: feed,
    count,
    limit,
    offset,
    scope: params.scope,
    sort,
    period: params.period ?? null,
    summary,
  };
}

/**
 * Summary over the same rows the list pages through: the search tier the list used decides the filter
 * (plain matches, plus tolerant-key matches for "normalized", or the wrong-layout reading).
 */
async function summarizeFilteredSet<Q extends RangeQuery & { or(filters: string): Q }>(
  build: () => Q,
  spec: HeSearchSpec,
  key: string | null,
  layoutKey: string | null,
  tier: HeTier,
) {
  const plainOr = hePlainOr(spec);
  const queries: Array<() => RangeQuery> = [];
  if (tier === "none" || !plainOr) queries.push(build);
  else if (tier === "layout") {
    const layoutOr = heKeyOr(spec, layoutKey);
    if (layoutOr) queries.push(() => build().or(layoutOr));
  } else {
    queries.push(() => build().or(plainOr));
    const keyOr = tier === "normalized" ? heKeyOr(spec, key) : null;
    if (keyOr) queries.push(() => heNotPlainOr(spec).reduce((query, exclusion) => query.or(exclusion), build().or(keyOr)));
  }
  const rows: SummaryRow[] = [];
  let total = 0;
  for (const make of queries) {
    const result = await readAllPages(make, Math.max(0, SALES_ACTIVITY_SUMMARY_MAX_ROWS - rows.length));
    rows.push(...result.rows);
    total += result.total;
  }
  return summarizeSalesActivityRows(rows, total);
}
