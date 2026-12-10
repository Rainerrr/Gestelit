import { createServiceSupabase } from "@/lib/supabase/client";
import { resolveSalesActivityCustomer } from "@/lib/data/sales-customer-ownership";
import { normalizeSalesInteger, normalizeSalesNumber, normalizeSalesText } from "@/lib/data/sales-log-utils";
import { addDays, isIsoDate, israelDate } from "@/lib/sales/dates";
import { resolveSalesNotificationsForRef } from "@/lib/data/sales-notifications";
import {
  isQuoteStale,
  quoteDaysWaiting,
  quoteWinRate,
  QUOTE_SNOOZE_DAYS,
  type QuoteStatus,
} from "@/lib/sales/quote-cadence";

export type SalesQuote = {
  id: string;
  sales_user_id: string;
  client_ref: string;
  customer_code: number | null;
  customer_name: string;
  quote_no: string | null;
  description: string | null;
  amount: number | null;
  currency: string;
  sent_on: string;
  status: QuoteStatus;
  status_changed_at: string;
  lost_reason: string | null;
  snooze_until: string | null;
  last_reminded_on: string | null;
  note: string | null;
  source: "manual" | "bina";
  created_at: string;
};

export type SalesQuoteView = SalesQuote & { days_waiting: number; is_stale: boolean; owner_name?: string | null; is_mine?: boolean };

const QUOTE_COLUMNS = "id,sales_user_id,client_ref,customer_code,customer_name,quote_no,description,amount,currency,sent_on,status,status_changed_at,lost_reason,snooze_until,last_reminded_on,note,source,created_at";

export class SalesQuoteValidationError extends Error {}

function withCadence(row: SalesQuote, today: string): SalesQuoteView {
  return { ...row, days_waiting: quoteDaysWaiting(row, today), is_stale: isQuoteStale(row, today) };
}

export type SalesQuoteInput = {
  customer_code?: unknown;
  local_client_id?: unknown;
  quote_no?: unknown;
  description?: unknown;
  amount?: unknown;
  currency?: unknown;
  sent_on?: unknown;
  note?: unknown;
};

/** Validates a rep's quick quote entry; the customer must be assigned to the rep. */
export function cleanSalesQuoteInput(input: SalesQuoteInput, today: string) {
  const sentOn = typeof input.sent_on === "string" && input.sent_on ? input.sent_on : today;
  if (!isIsoDate(sentOn) || sentOn > today || sentOn < addDays(today, -365)) throw new SalesQuoteValidationError("SALES_QUOTE_DATE_INVALID");
  const amount = normalizeSalesNumber(input.amount);
  if (amount !== null && amount < 0) throw new SalesQuoteValidationError("SALES_QUOTE_AMOUNT_INVALID");
  const currency = (normalizeSalesText(input.currency, 3) || "ILS").toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new SalesQuoteValidationError("SALES_QUOTE_CURRENCY_INVALID");
  return {
    customer_code: normalizeSalesInteger(input.customer_code),
    local_client_id: typeof input.local_client_id === "string" && input.local_client_id ? input.local_client_id : null,
    quote_no: normalizeSalesText(input.quote_no, 40) || null,
    description: normalizeSalesText(input.description, 500) || null,
    amount,
    currency,
    sent_on: sentOn,
    note: normalizeSalesText(input.note, 1000) || null,
  };
}

export async function createSalesQuote(salesUser: { id: string }, input: SalesQuoteInput, today = israelDate()) {
  const clean = cleanSalesQuoteInput(input, today);
  const customer = await resolveSalesActivityCustomer(salesUser.id, clean);
  const clientRef = customer.customer_code != null ? `bina:${customer.customer_code}` : `local:${customer.local_client_id}`;
  const { data, error } = await createServiceSupabase()
    .from("sales_quotes_manual")
    .insert({
      ...clean,
      ...customer,
      client_ref: clientRef,
      sales_user_id: salesUser.id,
      status: "sent",
      // The waiting period starts on the send date, not the day it was typed in.
      status_changed_at: `${clean.sent_on}T09:00:00Z`,
    })
    .select(QUOTE_COLUMNS)
    .single();
  if (error) throw new Error("SALES_QUOTE_CREATE_FAILED");
  return withCadence(data as SalesQuote, today);
}

export type SalesQuoteAction =
  | { action: "won" }
  | { action: "lost"; reason?: string | null }
  | { action: "snooze" }
  /** `since`: the status_changed_at to restore (undo of a one-tap); default now. */
  | { action: "reopen"; since?: string | null };

export function parseSalesQuoteAction(body: unknown): SalesQuoteAction {
  const value = body && typeof body === "object" ? body as Record<string, unknown> : {};
  switch (value.action) {
    case "won": return { action: "won" };
    case "lost": return { action: "lost", reason: normalizeSalesText(value.reason, 300) || null };
    case "snooze": return { action: "snooze" };
    case "reopen": {
      const since = typeof value.since === "string" && !Number.isNaN(Date.parse(value.since)) ? new Date(value.since).toISOString() : null;
      return { action: "reopen", since };
    }
    default: throw new SalesQuoteValidationError("SALES_QUOTE_ACTION_INVALID");
  }
}

/** Patch for one-tap buttons: "נכנסה עבודה" / "לא נסגר" / "דחה ליומיים". */
export function salesQuotePatch(action: SalesQuoteAction, now: Date, today: string) {
  const changedAt = now.toISOString();
  switch (action.action) {
    case "won": return { status: "won", status_changed_at: changedAt, snooze_until: null, lost_reason: null };
    case "lost": return { status: "lost", status_changed_at: changedAt, snooze_until: null, lost_reason: action.reason ?? null };
    // Snoozing clears the last reminder so the quote comes back as soon as the snooze ends.
    case "snooze": return { snooze_until: addDays(today, QUOTE_SNOOZE_DAYS), last_reminded_on: null };
    // Undo restores the previous waiting clock when given one (never a future time), so the days count is unchanged.
    case "reopen": {
      const since = action.since && action.since <= changedAt ? action.since : changedAt;
      return { status: "sent", status_changed_at: since, snooze_until: null, lost_reason: null, last_reminded_on: null };
    }
  }
}

/**
 * One-tap status on a quote. The rep who owns the quote may change it; a manager (sales_team_view) may change
 * any rep's quote (team scope covers every quote). Anyone else gets SALES_QUOTE_NOT_FOUND.
 */
export async function updateSalesQuoteForUser(
  salesUserId: string,
  id: string,
  action: SalesQuoteAction,
  now = new Date(),
  options: { canViewTeam?: boolean } = {},
) {
  const today = israelDate(now);
  const supabase = createServiceSupabase();
  // Reopening a quote that is still open (undo of "דחה ליומיים") keeps its waiting clock: only the snooze clears.
  if (action.action === "reopen" && !action.since) {
    let current = supabase.from("sales_quotes_manual").select("status,status_changed_at").eq("id", id);
    if (!options.canViewTeam) current = current.eq("sales_user_id", salesUserId);
    const { data: row } = await current.maybeSingle();
    const previous = row as { status?: string; status_changed_at?: string } | null;
    if (previous?.status === "sent" && previous.status_changed_at) action = { action: "reopen", since: new Date(previous.status_changed_at).toISOString() };
  }
  let query = supabase
    .from("sales_quotes_manual")
    .update(salesQuotePatch(action, now, today))
    .eq("id", id);
  if (!options.canViewTeam) query = query.eq("sales_user_id", salesUserId);
  const { data, error } = await query
    .select(QUOTE_COLUMNS)
    .maybeSingle();
  if (error) throw new Error("SALES_QUOTE_UPDATE_FAILED");
  if (!data) throw new Error("SALES_QUOTE_NOT_FOUND");
  await resolveSalesNotificationsForRef("quote", id);
  const quote = data as SalesQuote;
  return { ...withCadence(quote, today), is_mine: quote.sales_user_id === salesUserId };
}

/** The rep's own open quotes (stale first) plus recent outcomes. Optional client filter. */
export async function fetchSalesQuotesForUser(input: { salesUserId: string; clientRef?: string | null; canViewTeam?: boolean; today?: string }) {
  const today = input.today ?? israelDate();
  let query = createServiceSupabase()
    .from("sales_quotes_manual")
    .select(QUOTE_COLUMNS)
    .order("sent_on", { ascending: false })
    .limit(200);
  if (input.clientRef) query = query.eq("client_ref", input.clientRef);
  if (!(input.clientRef && input.canViewTeam)) query = query.eq("sales_user_id", input.salesUserId);
  const { data, error } = await query;
  if (error) throw new Error("SALES_QUOTES_FAILED");
  const rows = ((data ?? []) as SalesQuote[]).map((row) => ({ ...withCadence(row, today), is_mine: row.sales_user_id === input.salesUserId }));
  const open = rows.filter((row) => row.status === "sent");
  return {
    today,
    stale: open.filter((row) => row.is_stale).sort((a, b) => b.days_waiting - a.days_waiting),
    waiting: open.filter((row) => !row.is_stale),
    decided: rows.filter((row) => row.status !== "sent").slice(0, 20),
  };
}

export type RepQuoteSummary = {
  sales_user_id: string;
  rep_name: string;
  open: number;
  stale: number;
  won: number;
  lost: number;
  win_rate: number | null;
};

/** Pure grouping for the manager tab: stale quotes and win rate per rep. */
export function summarizeTeamQuotes(rows: SalesQuote[], names: Map<string, string>, today: string) {
  const views = rows.map((row) => ({ ...withCadence(row, today), owner_name: names.get(row.sales_user_id) ?? null }));
  const reps = new Map<string, RepQuoteSummary>();
  for (const row of views) {
    const rep = reps.get(row.sales_user_id) ?? {
      sales_user_id: row.sales_user_id, rep_name: row.owner_name ?? "לא ידוע", open: 0, stale: 0, won: 0, lost: 0, win_rate: null,
    };
    if (row.status === "sent") rep.open += 1;
    if (row.is_stale) rep.stale += 1;
    if (row.status === "won") rep.won += 1;
    if (row.status === "lost") rep.lost += 1;
    reps.set(row.sales_user_id, rep);
  }
  const summary = [...reps.values()].map((rep) => ({ ...rep, win_rate: quoteWinRate(rep.won, rep.lost) }))
    .sort((a, b) => b.stale - a.stale || a.rep_name.localeCompare(b.rep_name, "he"));
  const stale = views.filter((row) => row.is_stale).sort((a, b) => b.days_waiting - a.days_waiting);
  return { stale, reps: summary };
}

/** Manager view: all reps' quotes from the last 180 days. */
export async function fetchTeamQuotes(today = israelDate()) {
  const supabase = createServiceSupabase();
  const [quotes, users] = await Promise.all([
    supabase.from("sales_quotes_manual").select(QUOTE_COLUMNS).gte("sent_on", addDays(today, -180)).order("sent_on", { ascending: false }).limit(2000),
    supabase.from("sales_users").select("id,full_name"),
  ]);
  if (quotes.error || users.error) throw new Error("SALES_QUOTES_FAILED");
  const names = new Map(((users.data ?? []) as Array<{ id: string; full_name: string }>).map((user) => [user.id, user.full_name]));
  return { today, windowDays: 180, ...summarizeTeamQuotes((quotes.data ?? []) as SalesQuote[], names, today) };
}
