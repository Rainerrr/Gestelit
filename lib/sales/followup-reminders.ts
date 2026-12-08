import { isQuoteReminderDue, quoteDaysWaiting, type QuoteCadenceInput } from "./quote-cadence";

/** Activity statuses that still need the rep to act on next_action_date. */
export const OPEN_FOLLOW_UP_STATUSES = ["new", "open", "follow_up"] as const;

export type SalesNotificationDraft = {
  sales_user_id: string;
  type: "follow_up_due" | "follow_up_overdue" | "quote_follow_up";
  ref_type: "activity" | "quote";
  ref_id: string;
  title: string;
  body: string | null;
  link: string | null;
  due_at: string | null;
  dedupe_key: string;
};

export type FollowUpReminderSource = {
  id: string;
  sales_user_id: string | null;
  customer_name: string;
  customer_code: number | null;
  local_client_id: string | null;
  next_action_date: string | null;
  ai_next_action: string | null;
  status: string;
};

export function clientRefFor(row: { customer_code: number | null; local_client_id: string | null }): string | null {
  if (row.customer_code != null) return `bina:${row.customer_code}`;
  if (row.local_client_id) return `local:${row.local_client_id}`;
  return null;
}

function clientLink(row: { customer_code: number | null; local_client_id: string | null }) {
  const ref = clientRefFor(row);
  return ref ? `/sales/clients/${encodeURIComponent(ref)}` : "/sales/dashboard";
}

/**
 * Follow-ups due today get a "היום" reminder, earlier ones a "באיחור" reminder.
 * The dedupe key includes the follow-up date and the kind, so running the cron twice
 * is a no-op and moving the date creates a fresh reminder.
 */
export function buildFollowUpNotifications(rows: FollowUpReminderSource[], today: string): SalesNotificationDraft[] {
  return rows.flatMap((row) => {
    if (!row.sales_user_id || !row.next_action_date) return [];
    if (!(OPEN_FOLLOW_UP_STATUSES as readonly string[]).includes(row.status)) return [];
    if (row.next_action_date > today) return [];
    const overdue = row.next_action_date < today;
    const kind = overdue ? "overdue" : "due";
    return [{
      sales_user_id: row.sales_user_id,
      type: overdue ? "follow_up_overdue" : "follow_up_due",
      ref_type: "activity",
      ref_id: row.id,
      title: overdue ? `פולואפ באיחור: ${row.customer_name}` : `פולואפ להיום: ${row.customer_name}`,
      body: row.ai_next_action?.slice(0, 500) || null,
      link: clientLink(row),
      due_at: row.next_action_date,
      dedupe_key: `followup:${row.id}:${row.next_action_date}:${kind}`,
    } satisfies SalesNotificationDraft];
  });
}

export type QuoteReminderSource = QuoteCadenceInput & {
  id: string;
  sales_user_id: string;
  customer_name: string;
  quote_no: string | null;
  client_ref: string;
};

/** One reminder per due quote per morning; together they form the rep's digest in the bell. */
export function buildQuoteNotifications(rows: QuoteReminderSource[], today: string): SalesNotificationDraft[] {
  return rows.filter((row) => isQuoteReminderDue(row, today)).map((row) => {
    const days = quoteDaysWaiting(row, today);
    return {
      sales_user_id: row.sales_user_id,
      type: "quote_follow_up" as const,
      ref_type: "quote" as const,
      ref_id: row.id,
      title: `הצעה ${row.quote_no ? `${row.quote_no} ` : ""}ל${row.customer_name} ממתינה לתשובה`,
      body: `נשלחה לפני ${days} ימים ועדיין אין סטטוס`,
      link: `/sales/clients/${encodeURIComponent(row.client_ref)}`,
      due_at: today,
      dedupe_key: `quote:${row.id}:${today}`,
    };
  });
}
