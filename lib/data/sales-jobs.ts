import { createServiceSupabase } from "@/lib/supabase/client";
import { sortSalesJobs, type SalesJobRow } from "@/lib/sales/floor-state";
import { normalizeSalesText } from "@/lib/data/sales-log-utils";
import { buildHeSearchTerms, heTieredSearch } from "@/lib/search/hebrew";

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
  const build = () => {
    let query = createServiceSupabase()
      .from("mart_sales_job_status")
      .select(SALES_JOB_COLUMNS)
      .order("received_at", { ascending: false, nullsFirst: false });
    if (!input.canViewTeam) query = query.eq("account_manager_sales_user_id", input.salesUserId);
    if (input.customerCode != null) query = query.eq("customer_code", input.customerCode);
    if (input.openOnly) query = query.eq("is_open", true);
    if (search.kind === "order") query = query.eq("work_order_id", search.workOrderId);
    return query;
  };
  // Customer names match Hebrew-tolerantly ("הבימה" finds "תיאטרון הבמה"; "vcnv" typed on an English keyboard
  // finds "הבמה"); plain matches always come first and are never pushed out by tolerant ones.
  let data: unknown[];
  try {
    ({ rows: data } = await heTieredSearch<unknown, ReturnType<typeof build>>({
      build,
      spec: search.kind === "name"
        ? { pattern: `%${search.text}%`, ilike: ["customer_name", "title"], keyed: ["customer_name", "title"] }
        : { pattern: null, ilike: [], keyed: [] },
      terms: search.kind === "name" ? buildHeSearchTerms(search.text) : null,
      limit,
    }));
  } catch {
    throw new Error("SALES_JOBS_FAILED");
  }
  const rows = sortSalesJobs((data ?? []) as unknown as SalesJobRow[]);
  return { rows, limit, truncated: rows.length >= limit, search: search.kind };
}
