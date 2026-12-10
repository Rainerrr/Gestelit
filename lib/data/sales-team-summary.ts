import { createServiceSupabase } from "@/lib/supabase/client";
import { isSalesEventType, SALES_EVENT_TYPES, type SalesEventType } from "@/lib/data/sales-log-utils";
import { fetchTeamQuotes } from "@/lib/data/sales-quotes";
import { fetchSalesOwnerContactCounts, type SalesInvoicedCurrency, type SalesOwnerContactCounts } from "@/lib/data/sales-client-index";
import { SALES_QUICK_OUTCOME_IDS, salesActivityOutcome, type SalesQuickOutcomeId } from "@/lib/sales/quick-outcomes";
import { OPEN_FOLLOW_UP_STATUSES } from "@/lib/sales/followup-reminders";
import { israelDate } from "@/lib/sales/dates";
import type { SalesActivityPeriodRange } from "@/lib/sales/activity-period";

/**
 * Team page aggregates per rep (spec §4.8), for managers only (the route requires sales_team_view):
 * activities by type and outcome in the period (by logger), open follow-ups past their date (by logger),
 * quotes waiting (by quote owner, the 180-day quote window), customers without contact (by owner) and
 * BINA invoices in the period (by owner, per currency).
 */
const PAGE = 1000;
export const SALES_TEAM_SUMMARY_MAX_ROWS = 20000;

export type SalesTeamRepSummary = {
  sales_user_id: string | null;
  name: string;
  is_active: boolean;
  activities: number;
  by_type: Record<SalesEventType, number>;
  by_outcome: Record<SalesQuickOutcomeId, number>;
  overdue_follow_ups: number;
  quotes: { open: number; stale: number; won: number; lost: number; win_rate: number | null } | null;
  contact: Omit<SalesOwnerContactCounts, "sales_user_id" | "owner_name"> | null;
  invoiced: SalesInvoicedCurrency[] | null;
};

type ActivityRow = { sales_user_id: string | null; salesperson: string | null; event_type: string; status: string; quick_outcome: string | null };
type PagedQuery = PromiseLike<{ data: unknown[] | null; error: { message: string } | null }> & { range(from: number, to: number): PagedQuery };

async function readPaged<T>(make: () => PagedQuery, cap = SALES_TEAM_SUMMARY_MAX_ROWS) {
  const rows: T[] = [];
  for (let from = 0; from < cap; from += PAGE) {
    const { data, error } = await make().range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const page = (data ?? []) as T[];
    rows.push(...page);
    if (page.length < PAGE) return { rows, complete: true };
  }
  return { rows, complete: false };
}

const zeros = <K extends string>(keys: readonly K[]) => Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>;

function emptyRep(id: string | null, name: string, isActive: boolean): SalesTeamRepSummary {
  return {
    sales_user_id: id,
    name,
    is_active: isActive,
    activities: 0,
    by_type: zeros(SALES_EVENT_TYPES),
    by_outcome: zeros(SALES_QUICK_OUTCOME_IDS),
    overdue_follow_ups: 0,
    quotes: null,
    contact: null,
    invoiced: null,
  };
}

/**
 * Who gets a rep row even with no numbers: an active sales-portal user with a current sales role. Every sales_users
 * row gets the default sales_rep role on insert, so admin and purchasing portal users are left out here; they still
 * get a row when they logged activity, own customers or have follow-ups (the rows below add them).
 */
export function isListedSalesRep(user: { is_active: boolean; portal_role: string | null }, hasSalesRole: boolean) {
  return user.is_active && hasSalesRole && user.portal_role !== "purchasing" && user.portal_role !== "admin";
}

/** Pure assembly (exported for tests). */
export function buildSalesTeamSummary(input: {
  users: Array<{ id: string; full_name: string; is_active: boolean; listed: boolean }>;
  activities: ActivityRow[];
  overdue: Array<{ sales_user_id: string | null }>;
  quoteReps: Array<{ sales_user_id: string; open: number; stale: number; won: number; lost: number; win_rate: number | null }> | null;
  contact: SalesOwnerContactCounts[] | null;
  invoices: Array<{ account_manager_sales_user_id: string | null; currency: string | null; total_amount: number | string | null }> | null;
}) {
  const reps = new Map<string, SalesTeamRepSummary>();
  const names = new Map(input.users.map((user) => [user.id, user]));
  const repFor = (id: string | null, fallbackName?: string | null) => {
    const key = id ?? `name:${fallbackName ?? ""}`;
    let rep = reps.get(key);
    if (!rep) {
      const user = id ? names.get(id) : undefined;
      rep = emptyRep(id, user?.full_name ?? fallbackName ?? "לא ידוע", user?.is_active ?? false);
      reps.set(key, rep);
    }
    return rep;
  };
  for (const user of input.users) if (user.listed) repFor(user.id);
  for (const row of input.activities) {
    const rep = repFor(row.sales_user_id, row.salesperson);
    rep.activities += 1;
    if (isSalesEventType(row.event_type)) rep.by_type[row.event_type] += 1;
    const outcome = salesActivityOutcome(row);
    if (outcome) rep.by_outcome[outcome] += 1;
  }
  for (const row of input.overdue) if (row.sales_user_id) repFor(row.sales_user_id).overdue_follow_ups += 1;
  if (input.quoteReps) {
    for (const rep of reps.values()) if (rep.sales_user_id) rep.quotes = { open: 0, stale: 0, won: 0, lost: 0, win_rate: null };
    for (const row of input.quoteReps) {
      const { open, stale, won, lost, win_rate } = row;
      repFor(row.sales_user_id).quotes = { open, stale, won, lost, win_rate };
    }
  }
  if (input.contact) {
    for (const rep of reps.values()) {
      if (rep.sales_user_id) rep.contact = { customers: 0, active: 0, attention: 0, dormant: 0, unknown: 0, not_contacted_this_month: 0 };
    }
    for (const row of input.contact) {
      const { customers, active, attention, dormant, unknown, not_contacted_this_month } = row;
      repFor(row.sales_user_id, row.owner_name).contact = { customers, active, attention, dormant, unknown, not_contacted_this_month };
    }
  }
  if (input.invoices) {
    const byOwner = new Map<string, Map<string, SalesInvoicedCurrency>>();
    for (const row of input.invoices) {
      if (!row.account_manager_sales_user_id) continue;
      const currencies = byOwner.get(row.account_manager_sales_user_id) ?? new Map<string, SalesInvoicedCurrency>();
      const currency = row.currency || "UNKNOWN";
      const entry = currencies.get(currency) ?? { currency, total_amount: 0, invoice_count: 0 };
      entry.invoice_count += 1;
      if (row.total_amount != null) entry.total_amount = (entry.total_amount ?? 0) + Number(row.total_amount);
      currencies.set(currency, entry);
      byOwner.set(row.account_manager_sales_user_id, currencies);
    }
    for (const rep of reps.values()) if (rep.sales_user_id) rep.invoiced = [];
    for (const [ownerId, currencies] of byOwner) {
      repFor(ownerId).invoiced = [...currencies.values()].sort((a, b) =>
        (a.currency === "ILS" ? -1 : b.currency === "ILS" ? 1 : a.currency.localeCompare(b.currency)));
    }
  }
  const list = [...reps.values()].sort((a, b) => b.activities - a.activities || a.name.localeCompare(b.name, "he"));
  const totals = emptyRep(null, "סה״כ", true);
  totals.quotes = input.quoteReps ? { open: 0, stale: 0, won: 0, lost: 0, win_rate: null } : null;
  totals.contact = input.contact ? { customers: 0, active: 0, attention: 0, dormant: 0, unknown: 0, not_contacted_this_month: 0 } : null;
  const invoicedTotals = new Map<string, SalesInvoicedCurrency>();
  for (const rep of list) {
    totals.activities += rep.activities;
    for (const key of SALES_EVENT_TYPES) totals.by_type[key] += rep.by_type[key];
    for (const key of SALES_QUICK_OUTCOME_IDS) totals.by_outcome[key] += rep.by_outcome[key];
    totals.overdue_follow_ups += rep.overdue_follow_ups;
    if (totals.quotes && rep.quotes) {
      totals.quotes.open += rep.quotes.open;
      totals.quotes.stale += rep.quotes.stale;
      totals.quotes.won += rep.quotes.won;
      totals.quotes.lost += rep.quotes.lost;
    }
    if (totals.contact && rep.contact) {
      for (const key of ["customers", "active", "attention", "dormant", "unknown", "not_contacted_this_month"] as const) totals.contact[key] += rep.contact[key];
    }
    for (const item of rep.invoiced ?? []) {
      const entry = invoicedTotals.get(item.currency) ?? { currency: item.currency, total_amount: 0, invoice_count: 0 };
      entry.invoice_count += item.invoice_count;
      if (item.total_amount != null) entry.total_amount = (entry.total_amount ?? 0) + item.total_amount;
      invoicedTotals.set(item.currency, entry);
    }
  }
  if (totals.quotes) {
    const decided = totals.quotes.won + totals.quotes.lost;
    totals.quotes.win_rate = decided > 0 ? Math.round((totals.quotes.won / decided) * 100) : null;
  }
  totals.invoiced = input.invoices
    ? [...invoicedTotals.values()].sort((a, b) => (a.currency === "ILS" ? -1 : b.currency === "ILS" ? 1 : a.currency.localeCompare(b.currency)))
    : null;
  return { reps: list, totals };
}

async function bestEffort<T>(label: string, run: () => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch (error) {
    console.error(label, error);
    return null;
  }
}

/** The route has already checked sales_team_view; the owner-counts RPC re-checks it for viewerId. */
export async function fetchSalesTeamSummary(viewerId: string, period: SalesActivityPeriodRange, now = new Date()) {
  const supabase = createServiceSupabase();
  const today = israelDate(now);
  const nowIso = now.toISOString();
  const [users, roles, activities, overdue, quotes, contact, invoices] = await Promise.all([
    supabase.from("sales_users").select("id,full_name,is_active,portal_role"),
    supabase.from("sales_user_roles").select("sales_user_id,role_key,valid_from,valid_to"),
    readPaged<ActivityRow>(() => supabase
      .from("sales_activity_logs")
      .select("sales_user_id,salesperson,event_type,status,quick_outcome:metadata->>quickOutcome")
      .gte("event_at", period.from)
      .lte("event_at", period.to)
      .order("event_at", { ascending: true })
      .order("id", { ascending: true }) as unknown as PagedQuery),
    readPaged<{ sales_user_id: string | null }>(() => supabase
      .from("sales_activity_logs")
      .select("sales_user_id")
      .in("status", [...OPEN_FOLLOW_UP_STATUSES])
      .lt("next_action_date", today)
      .order("id", { ascending: true }) as unknown as PagedQuery),
    bestEffort("SALES_TEAM_SUMMARY_QUOTES_FAILED", () => fetchTeamQuotes(today)),
    fetchSalesOwnerContactCounts(viewerId),
    bestEffort("SALES_TEAM_SUMMARY_INVOICES_FAILED", () => readPaged<{ account_manager_sales_user_id: string | null; currency: string | null; total_amount: number | null }>(
      () => supabase
        .from("mart_sales_bina_invoices")
        .select("account_manager_sales_user_id,currency,total_amount")
        .gte("invoice_at", period.from)
        .lte("invoice_at", period.to)
        .not("account_manager_sales_user_id", "is", null)
        .order("bina_id", { ascending: true }) as unknown as PagedQuery,
    )),
  ]);
  if (users.error || roles.error) throw new Error("SALES_TEAM_SUMMARY_FAILED");
  const activeRoles = new Set(((roles.data ?? []) as Array<{ sales_user_id: string; role_key: string; valid_from: string | null; valid_to: string | null }>)
    .filter((row) => ["sales_rep", "sales_manager"].includes(row.role_key)
      && (!row.valid_from || row.valid_from <= nowIso) && (!row.valid_to || row.valid_to > nowIso))
    .map((row) => row.sales_user_id));
  const userRows = ((users.data ?? []) as Array<{ id: string; full_name: string; is_active: boolean; portal_role: string | null }>).map((user) => ({
    id: user.id,
    full_name: user.full_name,
    is_active: user.is_active,
    listed: isListedSalesRep(user, activeRoles.has(user.id)),
  }));
  const summary = buildSalesTeamSummary({
    users: userRows,
    activities: activities.rows,
    overdue: overdue.rows,
    quoteReps: quotes?.reps ?? null,
    contact,
    invoices: invoices?.rows ?? null,
  });
  return {
    period,
    today,
    ...summary,
    complete: activities.complete && overdue.complete && (invoices?.complete ?? true),
    quotesWindowDays: quotes?.windowDays ?? null,
    coverage: { activities: "gestelit_only" as const, invoices: invoices ? "bina_invoice_date" as const : "unavailable" as const, profitability: "unavailable" as const },
  };
}
