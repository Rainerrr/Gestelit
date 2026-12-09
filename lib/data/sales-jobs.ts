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

/** Longest pk"a number the prefix search widens to (work_order_id is an integer column). */
const MAX_ORDER_DIGITS = 9;

/**
 * PostgREST `or` filter matching pk"a numbers that START with the typed digits, so "911" already lists
 * 91101–91199 while the customer is on the line. work_order_id is an integer, so the prefix becomes numeric
 * ranges: 911, 9110–9119, 91100–91199, … up to MAX_ORDER_DIGITS digits. Built only from a parsed integer.
 */
export function salesJobOrderPrefixOr(workOrderId: number): string {
  const digits = String(Math.trunc(Math.abs(workOrderId)));
  const parts = [`work_order_id.eq.${digits}`];
  for (let extra = 1; digits.length + extra <= MAX_ORDER_DIGITS; extra += 1) {
    const scale = 10 ** extra;
    const from = Number(digits) * scale;
    parts.push(`and(work_order_id.gte.${from},work_order_id.lte.${from + scale - 1})`);
  }
  return parts.join(",");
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
    if (search.kind === "order") query = query.or(salesJobOrderPrefixOr(search.workOrderId));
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
  const otherOwner = rows.length === 0 && !input.canViewTeam && search.kind === "order"
    ? await salesJobOwnedByAnotherRep(input.salesUserId, search.workOrderId)
    : false;
  return { rows, limit, truncated: rows.length >= limit, search: search.kind, otherOwner };
}

/**
 * A rep's exact pk"a search found nothing in their own customers: is the job another rep's? Answers a bare flag so
 * the page can say "the customer's jobs are shown to the account manager" (spec §4.9) instead of "not found".
 * No row data leaves the server; a customer with no account manager is not flagged.
 */
async function salesJobOwnedByAnotherRep(salesUserId: string, workOrderId: number): Promise<boolean> {
  const { data, error } = await createServiceSupabase()
    .from("mart_sales_job_status")
    .select("work_order_id")
    .eq("work_order_id", workOrderId)
    .neq("account_manager_sales_user_id", salesUserId)
    .limit(1);
  if (error) return false;
  return Array.isArray(data) && data.length > 0;
}
