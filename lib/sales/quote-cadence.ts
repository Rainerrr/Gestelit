import { daysBetween, israelDate } from "./dates";

/**
 * Quote follow-up cadence (decision Q4 default, from Yuval at 2:22-2:28):
 * each morning a rep is reminded of quotes still unanswered 2 days after they were
 * sent (or last changed), then again every 3 days until a status is set.
 */
export const QUOTE_FIRST_REMINDER_DAYS = 2;
export const QUOTE_REPEAT_REMINDER_DAYS = 3;
export const QUOTE_SNOOZE_DAYS = 2;

export type QuoteStatus = "sent" | "won" | "lost";

export type QuoteCadenceInput = {
  status: QuoteStatus | string;
  sent_on: string;
  status_changed_at: string | null;
  snooze_until: string | null;
  last_reminded_on: string | null;
};

/** The day the current "waiting" period started: the later of sent date and last status change. */
export function quoteWaitingSince(quote: Pick<QuoteCadenceInput, "sent_on" | "status_changed_at">): string {
  const changed = quote.status_changed_at ? israelDate(new Date(quote.status_changed_at)) : null;
  return changed && changed > quote.sent_on ? changed : quote.sent_on;
}

export function quoteDaysWaiting(quote: QuoteCadenceInput, today: string): number {
  return Math.max(0, daysBetween(quoteWaitingSince(quote), today));
}

/** Stale = still waiting for an answer, unchanged for at least 2 days and not snoozed. */
export function isQuoteStale(quote: QuoteCadenceInput, today: string): boolean {
  if (quote.status !== "sent") return false;
  if (quote.snooze_until && quote.snooze_until > today) return false;
  return quoteDaysWaiting(quote, today) >= QUOTE_FIRST_REMINDER_DAYS;
}

/** Whether this morning's digest must include the quote. */
export function isQuoteReminderDue(quote: QuoteCadenceInput, today: string): boolean {
  if (!isQuoteStale(quote, today)) return false;
  if (!quote.last_reminded_on) return true;
  return daysBetween(quote.last_reminded_on, today) >= QUOTE_REPEAT_REMINDER_DAYS;
}

export type RepQuoteStats = { won: number; lost: number; open: number; stale: number; winRate: number | null };

/** Win rate = won / (won + lost); null when no quote has an outcome yet. */
export function quoteWinRate(won: number, lost: number): number | null {
  const decided = won + lost;
  return decided === 0 ? null : Math.round((won / decided) * 1000) / 10;
}
