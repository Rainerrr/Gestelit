import { salesFetch, withQuery, invalidateSales } from "@/lib/sales/fetcher";
import { addDays, israelDate } from "@/lib/sales/dates";
import { clientRefOf } from "@/lib/sales/data/activity";
import type { Due } from "@/lib/sales/labels";

/**
 * Follow-ups adapter (spec §3.2). Open follow-ups come from GET /api/sales/dashboard `followUps`
 * (personal) or GET /api/sales/team/dashboard `followUps` (managers). Done/snooze PATCH the activity
 * (only the logger may; others get 404).
 */

export type FollowUpItem = {
  id: string;
  clientRef: string | null;
  customerName: string;
  customerCode: number | null;
  localClientId: string | null;
  /** YYYY-MM-DD */
  dueDate: string | null;
  due: Due;
  /** Note line: next step, else the AI summary, else the raw note. */
  note: string | null;
  type: string;
  status: string;
  loggedAt: string | null;
  loggerId: string | null;
  loggerName: string | null;
};

type RawFollowUp = {
  id: string;
  sales_user_id?: string | null;
  salesperson?: string | null;
  customer_name?: string | null;
  customer_code?: number | null;
  local_client_id?: string | null;
  event_type?: string | null;
  event_at?: string | null;
  next_action_date?: string | null;
  ai_next_action?: string | null;
  ai_summary?: string | null;
  raw_note?: string | null;
  status?: string | null;
  follow_up_state?: "overdue" | "today" | "upcoming";
};

function toItem(row: RawFollowUp, today: string): FollowUpItem {
  const dueDate = row.next_action_date ?? null;
  const due: Due = row.follow_up_state === "overdue" ? "late"
    : row.follow_up_state === "today" ? "today"
      : row.follow_up_state === "upcoming" ? "upcoming"
        : dueDate && dueDate < today ? "late" : dueDate === today ? "today" : "upcoming";
  return {
    id: row.id,
    clientRef: clientRefOf(row),
    customerName: row.customer_name ?? "—",
    customerCode: row.customer_code ?? null,
    localClientId: row.local_client_id ?? null,
    dueDate,
    due,
    note: row.ai_next_action || row.ai_summary || row.raw_note || null,
    type: row.event_type ?? "follow_up",
    status: row.status ?? "follow_up",
    loggedAt: row.event_at ?? null,
    loggerId: row.sales_user_id ?? null,
    loggerName: row.salesperson ?? null,
  };
}

/** Overdue (oldest first) then due today. `includeUpcoming` keeps future ones too. */
const order = (items: FollowUpItem[]) =>
  [...items].sort((a, b) => (a.due === b.due ? (a.dueDate ?? "").localeCompare(b.dueDate ?? "") : a.due === "late" ? -1 : b.due === "late" ? 1 : a.due === "today" ? -1 : 1));

export type FollowUpList = { items: FollowUpItem[]; counts: { overdue: number; today: number; total: number } };

/** The viewer's own open follow-ups that are overdue or due today. */
export async function listDueFollowUps(options: { includeUpcoming?: boolean; signal?: AbortSignal } = {}): Promise<FollowUpList> {
  const json = await salesFetch<{ followUps?: RawFollowUp[]; followUpCounts?: { total?: number; overdue?: number; dueToday?: number } }>(
    withQuery("/api/sales/dashboard", { scope: "personal", view: "followups" }), { signal: options.signal },
  );
  const today = israelDate();
  const all = (json.followUps ?? []).map((row) => toItem(row, today));
  const items = order(options.includeUpcoming ? all : all.filter((item) => item.due !== "upcoming"));
  return {
    items,
    counts: {
      overdue: json.followUpCounts?.overdue ?? all.filter((item) => item.due === "late").length,
      today: json.followUpCounts?.dueToday ?? all.filter((item) => item.due === "today").length,
      total: json.followUpCounts?.total ?? all.length,
    },
  };
}

/** Managers: every rep's overdue/today follow-ups, for "בצוות: דורש תשומת לב" (grouped by logger in the view). */
export async function listTeamFollowUps(signal?: AbortSignal): Promise<FollowUpItem[]> {
  const json = await salesFetch<{ followUps?: RawFollowUp[] }>("/api/sales/team/dashboard", { signal });
  const today = israelDate();
  return order((json.followUps ?? []).map((row) => toItem(row, today)).filter((item) => item.due !== "upcoming"));
}

/** Moves the follow-up date `days` Israel days from today. */
export async function snoozeFollowUp(id: string, days: number) {
  await salesFetch(`/api/sales/activity/${encodeURIComponent(id)}`, {
    method: "PATCH", json: { next_action_date: addDays(israelDate(), days), status: "follow_up" },
  });
  invalidateSales();
}

/** "טופל": status done. */
export async function markFollowUpDone(id: string) {
  await salesFetch(`/api/sales/activity/${encodeURIComponent(id)}`, { method: "PATCH", json: { status: "done" } });
  invalidateSales();
}

/** Undo for done/snooze: restore the previous date and status. */
export async function restoreFollowUp(id: string, previous: { dueDate: string | null; status: string }) {
  await salesFetch(`/api/sales/activity/${encodeURIComponent(id)}`, {
    method: "PATCH", json: { next_action_date: previous.dueDate, status: previous.status },
  });
  invalidateSales();
}
