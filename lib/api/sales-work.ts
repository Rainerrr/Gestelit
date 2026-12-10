import type { SalesJobRow } from "@/lib/sales/floor-state";
import type { SalesNotification } from "@/lib/data/sales-notifications";
import type { RepQuoteSummary, SalesQuoteView } from "@/lib/data/sales-quotes";
import type { SalesMonthInvoiced } from "@/lib/data/sales-kpi";
import type { SalesViewScope } from "@/lib/sales/scope";

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(typeof payload.error === "string" ? payload.error
      : response.status === 401 ? "SALES_UNAUTHORIZED"
      : response.status === 403 ? "SALES_FORBIDDEN" : "REQUEST_FAILED");
  }
  return response.json() as Promise<T>;
}

function query(params: Record<string, string | number | boolean | null | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params))
    if (value !== null && value !== undefined && value !== "") search.set(key, String(value));
  const text = search.toString();
  return text ? `?${text}` : "";
}

export type SalesJobsResponse = { rows: SalesJobRow[]; truncated: boolean; scope: SalesViewScope; canViewTeam: boolean; search: string; /** A rep's exact pk"a search matched only another rep's customer. */ otherOwner?: boolean };

export async function fetchSalesJobsApi(params: { q?: string; customerCode?: number | null; open?: boolean; scope?: SalesViewScope; limit?: number }, signal?: AbortSignal) {
  return json<SalesJobsResponse>(await fetch(`/api/sales/jobs${query({
    q: params.q, customerCode: params.customerCode ?? undefined, open: params.open === false ? 0 : undefined, scope: params.scope, limit: params.limit,
  })}`, { credentials: "include", signal }));
}

export async function fetchSalesNotificationsApi(signal?: AbortSignal) {
  return json<{ rows: SalesNotification[]; unread: number }>(await fetch("/api/sales/notifications", { credentials: "include", signal }));
}

export async function markSalesNotificationsReadApi(ids: string[] = []) {
  return json<{ ok: true }>(await fetch("/api/sales/notifications", {
    method: "PATCH", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids }),
  }));
}

export type SalesQuotesResponse = { today: string; stale: SalesQuoteView[]; waiting: SalesQuoteView[]; decided: SalesQuoteView[] };

export async function fetchSalesQuotesApi(params: { clientRef?: string } = {}, signal?: AbortSignal) {
  return json<SalesQuotesResponse>(await fetch(`/api/sales/quotes${query({ clientRef: params.clientRef })}`, { credentials: "include", signal }));
}

export type NewSalesQuote = {
  customer_code?: number | null;
  local_client_id?: string | null;
  quote_no?: string;
  description?: string;
  amount?: string;
  currency?: string;
  sent_on?: string;
};

export async function createSalesQuoteApi(payload: NewSalesQuote) {
  return json<{ quote: SalesQuoteView }>(await fetch("/api/sales/quotes", {
    method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
  }));
}

export async function updateSalesQuoteApi(id: string, action: "won" | "lost" | "snooze" | "reopen", reason?: string) {
  return json<{ quote: SalesQuoteView }>(await fetch(`/api/sales/quotes/${encodeURIComponent(id)}`, {
    method: "PATCH", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, reason }),
  }));
}

export type TeamQuotesResponse = { today: string; windowDays: number; stale: SalesQuoteView[]; reps: RepQuoteSummary[] };

export async function fetchTeamQuotesApi(signal?: AbortSignal) {
  return json<TeamQuotesResponse>(await fetch("/api/sales/quotes/team", { credentials: "include", signal }));
}

export async function fetchSalesMonthInvoicedApi(params: { month?: string; scope?: SalesViewScope } = {}, signal?: AbortSignal) {
  return json<SalesMonthInvoiced>(await fetch(`/api/sales/kpi${query(params)}`, { credentials: "include", signal }));
}

/** "קבע פולואפ": a follow-up activity with a date, through the existing activity route. */
export async function createSalesFollowUpApi(payload: { customer_code?: number | null; local_client_id?: string | null; customer_name: string; date: string; note: string }) {
  const form = new FormData();
  form.set("event_type", "follow_up");
  form.set("status", "follow_up");
  form.set("customer_name", payload.customer_name);
  if (payload.customer_code != null) form.set("customer_code", String(payload.customer_code));
  if (payload.local_client_id) form.set("local_client_id", payload.local_client_id);
  form.set("raw_note", payload.note || "פולואפ שנקבע מכרטיס הלקוח");
  form.set("ai_next_action", payload.note || "לחזור ללקוח");
  form.set("next_action_date", payload.date);
  form.set("contact_occurred", "false");
  return json<{ activity: { id: string } }>(await fetch("/api/sales/activity", { method: "POST", credentials: "include", body: form }));
}
