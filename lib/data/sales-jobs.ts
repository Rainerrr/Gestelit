import { createServiceSupabase } from "@/lib/supabase/client";
import { sortSalesJobs, type SalesJobRow } from "@/lib/sales/floor-state";
import { normalizeSalesText } from "@/lib/data/sales-log-utils";

export const SALES_JOB_COLUMNS = [
  "bina_id", "work_order_id", "customer_code", "customer_name", "title", "received_at", "due_at", "due_date",
  "status_text", "quantity", "account_manager", "floor_state", "floor_station", "planned_quantity", "completed_good",
  "last_delivery_no", "last_delivery_at", "is_open", "is_late", "is_due_today", "synced_at", "release_at",
].join(",");

export type SalesJobsQuery = {
  salesUserId: string;
  canViewTeam: boolean;
  /** Free text: a customer name, or a pk"a (production order) number. */
  q?: string | null;
  customerCode?: number | null;
  openOnly?: boolean;
  limit?: number;
};

/** Splits the search box into a pk"a number or a customer-name fragment. */
export function parseSalesJobSearch(value: string | null | undefined) {
  const text = normalizeSalesText(value, 120).replace(/[%,()*\\]/g, " ").replace(/\s+/g, " ").trim();
  if (!text) return { kind: "none" as const };
  const digits = text.replace(/^(פק"?ע|פק״ע|פקע)\s*/u, "").trim();
  if (/^\d{3,9}$/.test(digits)) return { kind: "order" as const, workOrderId: Number(digits) };
  return { kind: "name" as const, text };
}

/**
 * Where-is-my-job lookup (plan 1.2). Scope is enforced here, on the server:
 * a rep sees only orders of customers assigned to them; team view is opt-in by permission.
 */
export async function fetchSalesJobs(input: SalesJobsQuery) {
  const limit = Math.min(200, Math.max(1, Math.floor(input.limit ?? 50)));
  const search = parseSalesJobSearch(input.q);
  let query = createServiceSupabase()
    .from("mart_sales_job_status")
    .select(SALES_JOB_COLUMNS)
    .order("received_at", { ascending: false, nullsFirst: false })
    .limit(limit);
  if (!input.canViewTeam) query = query.eq("account_manager_sales_user_id", input.salesUserId);
  if (input.customerCode != null) query = query.eq("customer_code", input.customerCode);
  if (input.openOnly) query = query.eq("is_open", true);
  if (search.kind === "order") query = query.eq("work_order_id", search.workOrderId);
  if (search.kind === "name") query = query.or(`customer_name.ilike.%${search.text}%,title.ilike.%${search.text}%`);
  const { data, error } = await query;
  if (error) throw new Error("SALES_JOBS_FAILED");
  const rows = sortSalesJobs((data ?? []) as unknown as SalesJobRow[]);
  return { rows, limit, truncated: rows.length >= limit, search: search.kind };
}
