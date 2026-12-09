import type { NewSalesQuote, SalesQuotesResponse, TeamQuotesResponse } from "@/lib/api/sales-work";
import type { SalesQuoteView } from "@/lib/data/sales-quotes";
import { salesFetch, SalesApiError, withQuery, invalidateSales } from "@/lib/sales/fetcher";

/**
 * Quotes adapter (contract §6). Same endpoints as lib/api/sales-work.ts, through salesFetch.
 * PATCH: the quote's rep or any manager may update it (contract §6, §9); another rep gets 404, shown as
 * "אין הרשאה לעדכן" (403 too, for an older server). `quote.is_mine` tells a manager whose quote it is.
 */

export type QuoteView = SalesQuoteView;
export type QuoteAction = "won" | "lost" | "snooze" | "reopen";

export async function listQuotes(params: { clientRef?: string | null } = {}, signal?: AbortSignal): Promise<SalesQuotesResponse> {
  return salesFetch<SalesQuotesResponse>(withQuery("/api/sales/quotes", { clientRef: params.clientRef }), { signal });
}

export async function listTeamQuotes(signal?: AbortSignal): Promise<TeamQuotesResponse> {
  return salesFetch<TeamQuotesResponse>("/api/sales/quotes/team", { signal });
}

/**
 * `options.since` (reopen only): the quote's previous status_changed_at, so an undo restores the waiting clock
 * instead of restarting it (spec §4.2: the quote comes back exactly as before).
 */
export async function updateQuote(id: string, action: QuoteAction, reason?: string | null, options: { since?: string | null } = {}): Promise<QuoteView> {
  try {
    const json = await salesFetch<{ quote: QuoteView }>(`/api/sales/quotes/${encodeURIComponent(id)}`, {
      method: "PATCH", json: { action, reason: reason || undefined, since: action === "reopen" && options.since ? options.since : undefined },
    });
    invalidateSales();
    return json.quote;
  } catch (error) {
    if (error instanceof SalesApiError && (error.status === 403 || (error.status === 404 && error.code === "SALES_QUOTE_NOT_FOUND")))
      throw new SalesApiError(error.status, error.code, error.payload, "אין הרשאה לעדכן");
    throw error;
  }
}

export type CreateQuoteInput = {
  clientRef: string;
  quoteNo?: string | null;
  description?: string | null;
  amount?: number | string | null;
  currency?: string | null;
  /** YYYY-MM-DD, within the last 365 days; default today (server). */
  sentOn?: string | null;
  note?: string | null;
};

export async function createQuote(input: CreateQuoteInput): Promise<QuoteView> {
  const payload: NewSalesQuote & { note?: string } = {};
  if (input.clientRef.startsWith("bina:")) payload.customer_code = Number(input.clientRef.slice(5));
  else if (input.clientRef.startsWith("local:")) payload.local_client_id = input.clientRef.slice(6);
  else throw new SalesApiError(400, "SALES_CLIENT_SELECTION_REQUIRED", {}, "בחרו לקוח מהרשימה.");
  if (input.quoteNo?.trim()) payload.quote_no = input.quoteNo.trim();
  if (input.description?.trim()) payload.description = input.description.trim();
  if (input.amount !== null && input.amount !== undefined && input.amount !== "") payload.amount = String(input.amount);
  if (input.currency) payload.currency = input.currency;
  if (input.sentOn) payload.sent_on = input.sentOn;
  if (input.note?.trim()) payload.note = input.note.trim();
  const json = await salesFetch<{ quote: QuoteView }>("/api/sales/quotes", { method: "POST", json: payload });
  invalidateSales();
  return json.quote;
}
