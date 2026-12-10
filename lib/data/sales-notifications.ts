import { createServiceSupabase } from "@/lib/supabase/client";
import { israelDate } from "@/lib/sales/dates";
import {
  buildFollowUpNotifications,
  buildQuoteNotifications,
  OPEN_FOLLOW_UP_STATUSES,
  type FollowUpReminderSource,
  type QuoteReminderSource,
  type SalesNotificationDraft,
} from "@/lib/sales/followup-reminders";

export type SalesNotification = {
  id: string;
  type: SalesNotificationDraft["type"];
  ref_type: "activity" | "quote";
  ref_id: string;
  title: string;
  body: string | null;
  link: string | null;
  due_at: string | null;
  read_at: string | null;
  created_at: string;
};

const NOTIFICATION_COLUMNS = "id,type,ref_type,ref_id,title,body,link,due_at,read_at,created_at";

/** Open (unresolved) notifications for the bell, newest first. */
export async function listSalesNotifications(salesUserId: string, limit = 40) {
  const { data, error } = await createServiceSupabase()
    .from("sales_notifications")
    .select(NOTIFICATION_COLUMNS)
    .eq("sales_user_id", salesUserId)
    .is("resolved_at", null)
    .order("created_at", { ascending: false })
    .limit(Math.min(100, Math.max(1, limit)));
  if (error) throw new Error("SALES_NOTIFICATIONS_FAILED");
  const rows = (data ?? []) as SalesNotification[];
  return { rows, unread: rows.filter((row) => !row.read_at).length };
}

/** Marks the user's own notifications as read (all open ones when ids is empty). */
export async function markSalesNotificationsRead(salesUserId: string, ids: string[]) {
  let query = createServiceSupabase()
    .from("sales_notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("sales_user_id", salesUserId)
    .is("read_at", null)
    .is("resolved_at", null);
  if (ids.length) query = query.in("id", ids.slice(0, 100));
  const { error } = await query;
  if (error) throw new Error("SALES_NOTIFICATIONS_FAILED");
}

/** A follow-up done or a quote answered removes its reminders from the bell. */
export async function resolveSalesNotificationsForRef(refType: "activity" | "quote", refId: string) {
  const { error } = await createServiceSupabase()
    .from("sales_notifications")
    .update({ resolved_at: new Date().toISOString() })
    .eq("ref_type", refType)
    .eq("ref_id", refId)
    .is("resolved_at", null);
  if (error) throw new Error("SALES_NOTIFICATIONS_FAILED");
}

/** Insert drafts; existing (sales_user_id, dedupe_key) pairs are left untouched. */
export async function insertSalesNotifications(drafts: SalesNotificationDraft[]) {
  if (drafts.length === 0) return 0;
  const { data, error } = await createServiceSupabase()
    .from("sales_notifications")
    .upsert(drafts, { onConflict: "sales_user_id,dedupe_key", ignoreDuplicates: true })
    .select("id");
  if (error) throw new Error("SALES_NOTIFICATIONS_WRITE_FAILED");
  return (data ?? []).length;
}

/**
 * Morning follow-up reminders: every open follow-up dated today or earlier, with no
 * look-back limit. A "today" reminder is resolved once the day passes and the
 * "overdue" one takes over. Optional salesUserId limits the run to one rep.
 */
export async function runSalesFollowUpReminders(input: { today?: string; salesUserId?: string } = {}) {
  const today = input.today ?? israelDate();
  const supabase = createServiceSupabase();
  let query = supabase
    .from("sales_activity_logs")
    .select("id,sales_user_id,customer_name,customer_code,local_client_id,next_action_date,ai_next_action,status")
    .in("status", [...OPEN_FOLLOW_UP_STATUSES])
    .not("sales_user_id", "is", null)
    .lte("next_action_date", today)
    .order("next_action_date", { ascending: true })
    .limit(2000);
  if (input.salesUserId) query = query.eq("sales_user_id", input.salesUserId);
  const { data, error } = await query;
  if (error) throw new Error("SALES_FOLLOW_UP_REMINDERS_FAILED");
  const drafts = buildFollowUpNotifications((data ?? []) as FollowUpReminderSource[], today);
  const created = await insertSalesNotifications(drafts);

  // A follow-up that is open again with the same date (undo of "טופל", or a resolving report undone) keeps its
  // dedupe key, so the insert above skips it: reopen that reminder, or the bell's "באיחור" count falls behind the
  // Today queue (both count open follow-ups dated before today).
  const keys = drafts.map((draft) => draft.dedupe_key);
  for (let start = 0; start < keys.length; start += 100) {
    let reopen = supabase
      .from("sales_notifications")
      .update({ resolved_at: null })
      .in("dedupe_key", keys.slice(start, start + 100))
      .not("resolved_at", "is", null);
    if (input.salesUserId) reopen = reopen.eq("sales_user_id", input.salesUserId);
    const { error: reopenError } = await reopen;
    if (reopenError) throw new Error("SALES_FOLLOW_UP_REMINDERS_FAILED");
  }

  // Yesterday's "today" reminders are superseded by the overdue ones.
  let stale = supabase
    .from("sales_notifications")
    .update({ resolved_at: new Date().toISOString() })
    .eq("type", "follow_up_due")
    .lt("due_at", today)
    .is("resolved_at", null);
  if (input.salesUserId) stale = stale.eq("sales_user_id", input.salesUserId);
  const { error: staleError } = await stale;
  if (staleError) throw new Error("SALES_FOLLOW_UP_REMINDERS_FAILED");
  return { today, candidates: drafts.length, created };
}

/** Morning quote digest per the Q4 cadence; marks each included quote as reminded today. */
export async function runSalesQuoteReminders(input: { today?: string } = {}) {
  const today = input.today ?? israelDate();
  const supabase = createServiceSupabase();
  const { data, error } = await supabase
    .from("sales_quotes_manual")
    .select("id,sales_user_id,customer_name,quote_no,client_ref,status,sent_on,status_changed_at,snooze_until,last_reminded_on")
    .eq("status", "sent")
    .lte("sent_on", today)
    .order("sent_on", { ascending: true })
    .limit(2000);
  if (error) throw new Error("SALES_QUOTE_REMINDERS_FAILED");
  const drafts = buildQuoteNotifications((data ?? []) as QuoteReminderSource[], today);
  const created = await insertSalesNotifications(drafts);
  const ids = drafts.map((draft) => draft.ref_id);
  if (ids.length) {
    const { error: markError } = await supabase
      .from("sales_quotes_manual")
      .update({ last_reminded_on: today })
      .in("id", ids);
    if (markError) throw new Error("SALES_QUOTE_REMINDERS_FAILED");
    // Keep one bell row per quote: the earlier reminder is replaced by today's.
    const { error: olderError } = await supabase
      .from("sales_notifications")
      .update({ resolved_at: new Date().toISOString() })
      .eq("type", "quote_follow_up")
      .in("ref_id", ids)
      .lt("due_at", today)
      .is("resolved_at", null);
    if (olderError) throw new Error("SALES_QUOTE_REMINDERS_FAILED");
  }
  return { today, candidates: drafts.length, created, reps: new Set(drafts.map((draft) => draft.sales_user_id)).size };
}
