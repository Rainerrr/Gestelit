import { createServiceSupabase } from "@/lib/supabase/client";
import { israelDate } from "@/lib/sales/dates";
import { OPEN_FOLLOW_UP_STATUSES } from "@/lib/sales/followup-reminders";
import type { SalesActivityLog } from "@/lib/data/sales-log";

export type OpenFollowUp = Pick<SalesActivityLog,
  "id" | "sales_user_id" | "salesperson" | "customer_name" | "customer_code" | "local_client_id" | "event_type" | "event_at"
  | "next_action_date" | "ai_next_action" | "ai_summary" | "raw_note" | "status"> & {
  follow_up_state: "overdue" | "today" | "upcoming";
};

/**
 * Every open follow-up ordered by its follow-up date, with no limit on when the activity
 * was logged (the old AI summary only looked back 89 days). salesUserId null = whole team.
 */
export async function fetchOpenSalesFollowUps(input: { salesUserId: string | null; limit?: number; today?: string }) {
  const today = input.today ?? israelDate();
  const limit = Math.min(200, Math.max(1, input.limit ?? 50));
  let query = createServiceSupabase()
    .from("sales_activity_logs")
    .select("id,sales_user_id,salesperson,customer_name,customer_code,local_client_id,event_type,event_at,next_action_date,ai_next_action,ai_summary,raw_note,status", { count: "exact" })
    .in("status", [...OPEN_FOLLOW_UP_STATUSES])
    .not("next_action_date", "is", null)
    .order("next_action_date", { ascending: true })
    .order("event_at", { ascending: false })
    .limit(limit);
  if (input.salesUserId) query = query.eq("sales_user_id", input.salesUserId);
  const { data, error, count } = await query;
  if (error) throw new Error("SALES_FOLLOW_UPS_FAILED");
  const rows = ((data ?? []) as OpenFollowUp[]).map((row) => ({
    ...row,
    follow_up_state: (row.next_action_date! < today ? "overdue" : row.next_action_date === today ? "today" : "upcoming") as OpenFollowUp["follow_up_state"],
  }));
  return {
    today,
    rows,
    total: count ?? rows.length,
    overdue: rows.filter((row) => row.follow_up_state === "overdue").length,
    dueToday: rows.filter((row) => row.follow_up_state === "today").length,
  };
}
