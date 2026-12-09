import { israelDate } from "@/lib/sales/dates";
import { israelMidnight } from "@/lib/sales/activity-period";

/** First day (YYYY-MM-01) of the current Israel calendar month. */
export function israelMonthStart(now: Date = new Date()): string {
  return `${israelDate(now).slice(0, 7)}-01`;
}

/**
 * "Did the customer get a contact this calendar month?" (B2, BINA's monthly-contact rule). The input is the
 * customer's last human contact (mart_sales_client_dormancy.last_human_contact_at). Same rule as the SQL view
 * mart_sales_monthly_contact.contacted_this_month.
 */
export function contactedThisMonth(lastHumanContactAt: string | null | undefined, now: Date = new Date()): boolean {
  if (!lastHumanContactAt) return false;
  const at = Date.parse(lastHumanContactAt);
  if (Number.isNaN(at)) return false;
  return at >= israelMidnight(israelMonthStart(now));
}
