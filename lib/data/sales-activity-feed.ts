import { createServiceSupabase } from "@/lib/supabase/client";
import { buildHeSearchTerms, heTieredSearch } from "@/lib/search/hebrew";
import {
  isSalesEventType,
  isSalesStatus,
  normalizeSalesText,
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
  loggerId?: string | null;
  ownerId?: string | null;
  sort?: SalesActivitySort | null;
  limit?: number | null;
  offset?: number | null;
};

const FEED_COLUMNS = [
  "id", "sales_user_id", "event_type", "event_at", "salesperson", "customer_name", "customer_code", "local_client_id",
  "client_ref", "contact_person", "contact_occurred", "raw_note", "ai_summary", "ai_next_action", "next_action_date",
  "estimated_revenue", "actual_revenue", "currency", "status", "source", "customer_group", "account_manager",
  "account_manager_sales_user_id", "created_at", "updated_at",
].join(",");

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
export async function fetchSalesActivityFeed(
  viewer: { id: string; canViewTeam: boolean },
  params: SalesActivityFeedParams,
) {
  if (params.scope === "team" && !viewer.canViewTeam) throw new Error("SALES_FORBIDDEN");
  const loggerId = cleanUuid(params.loggerId);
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

  const build = () => {
    let query = supabase.from("mart_sales_activity_scoped").select(FEED_COLUMNS, { count: "exact" });
    if (params.scope === "mine") query = query.eq("sales_user_id", viewer.id);
    if (params.scope === "my_customers") query = query.eq("account_manager_sales_user_id", viewer.id);
    if (loggerId && params.scope !== "mine") query = query.eq("sales_user_id", loggerId);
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
  const { rows, count } = await heTieredSearch<ScopedActivityRow, ReturnType<typeof build>>({
    build,
    spec: { pattern: likePattern(params.search), ilike: columns, keyed: columns },
    terms: searchText ? buildHeSearchTerms(searchText) : null,
    offset,
    limit,
  });

  const ids = rows.map((row) => row.id);
  const [withAttachments, touches, reasons] = await Promise.all([
    attachSalesAttachments(rows),
    fetchSalesTouchLabels(ids),
    fetchSalesContactReasons(ids),
  ]);
  const feed: SalesActivityFeedRow[] = withAttachments.map((row) => ({
    id: row.id,
    event_at: row.event_at,
    event_type: row.event_type,
    status: row.status,
    client_ref: row.client_ref,
    customer_code: row.customer_code,
    local_client_id: row.local_client_id,
    customer_name: row.customer_name,
    customer_group: row.customer_group,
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
    owner_sales_user_id: row.account_manager_sales_user_id,
    owner_name: row.account_manager,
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
  };
}
