import { NextResponse } from "next/server";
import { salesRouteError } from "@/app/api/admin/sales-daily-log/_route-utils";
import { requireSalesCustomersAccess } from "./_access";
import { createServiceSupabase } from "@/lib/supabase/client";
import { normalizeSalesInteger, normalizeSalesText } from "@/lib/data/sales-log-utils";
import { buildHeSearchTerms, heTieredSearch } from "@/lib/search/hebrew";

export const dynamic = "force-dynamic";
type Row = Record<string, unknown>;

/**
 * BINA invoices of the last 12 months (per currency) and the last logged activity for the listed customers, from
 * mart_sales_client_index (spec §5.22: the owner needs to see which unassigned customers matter). Optional: on a
 * database without the view the rows go out as before and the page hides those two columns.
 */
async function withRevenueAndActivity(db: ReturnType<typeof createServiceSupabase>, rows: Row[]) {
  const refs = rows.map((row) => row.client_ref).filter((ref): ref is string => typeof ref === "string");
  if (!refs.length) return rows;
  const { data, error } = await db.from("mart_sales_client_index").select("client_ref,invoiced_12m,last_activity_at").in("client_ref", refs);
  if (error || !data) return rows;
  const byRef = new Map((data as Row[]).map((row) => [row.client_ref, row]));
  return rows.map((row) => {
    const extra = byRef.get(row.client_ref);
    return { ...row, invoiced_12m: extra?.invoiced_12m ?? [], last_activity_at: extra?.last_activity_at ?? null };
  });
}

export async function GET(request: Request) {
  try {
    await requireSalesCustomersAccess(request);
    const url = new URL(request.url);
    const search = url.searchParams.get("search");
    const text = normalizeSalesText(search, 120).replace(/[(),]/g, " ").replaceAll("%", "\\%").replaceAll("_", "\\_");
    const pattern = text ? `%${text}%` : null;
    const owner = url.searchParams.get("owner");
    const rawOffset = Number(url.searchParams.get("offset") ?? 0);
    const offset = Number.isFinite(rawOffset) ? Math.max(0, rawOffset) : 0;
    const db = createServiceSupabase();
    const build = () => {
      let query = db.from("sales_customer_directory").select("client_ref,customer_code,customer_name,salesperson,account_manager,account_manager_sales_user_id,source_updated_at", { count: "exact" })
        .order("customer_name").order("client_ref");
      if (owner === "unassigned") query = query.is("account_manager_sales_user_id", null);
      else if (owner) query = query.eq("account_manager_sales_user_id", owner);
      return query;
    };
    // Hebrew-tolerant: plain matches first, then full/defective spelling and wrong-keyboard matches (lib/search/hebrew.ts).
    const customersSearch = heTieredSearch<Record<string, unknown>, ReturnType<typeof build>>({
      build,
      spec: { pattern, ilike: ["customer_name", "account_manager"], keyed: ["customer_name", "account_manager"], eq: [["customer_code", normalizeSalesInteger(search) ?? -1]] },
      terms: pattern ? buildHeSearchTerms(text) : null,
      offset,
      limit: 30,
    }).then((result) => ({ data: result.rows, count: result.count, error: null }), () => ({ data: null, count: null, error: new Error("SALES_CUSTOMERS_FAILED") }));
    const [customers, users, unassigned] = await Promise.all([
      customersSearch,
      db.from("sales_users").select("id,full_name").eq("is_active", true).order("full_name"),
      // Customers no rep can see until an owner is assigned (S2 coverage banner).
      db.from("sales_customer_directory").select("client_ref", { count: "exact", head: true }).is("account_manager_sales_user_id", null),
    ]);
    if (customers.error || users.error) throw new Error("SALES_CUSTOMERS_FAILED");
    const rows = await withRevenueAndActivity(db, (customers.data ?? []) as Row[]);
    return NextResponse.json({ rows, count: customers.count, users: users.data, unassignedCount: unassigned.error ? null : unassigned.count ?? 0 });
  } catch (error) { return salesRouteError(error); }
}
export async function POST(request: Request) {
  try {
    await requireSalesCustomersAccess(request, { write: true });
    const body = await request.json();
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (typeof body.clientRef !== "string" || body.clientRef.length > 100 || !uuid.test(body.salesUserId ?? "") || (body.expectedOwner != null && !uuid.test(body.expectedOwner))) return NextResponse.json({ error: "INVALID_PAYLOAD" }, { status: 400 });
    const { data, error } = await createServiceSupabase().rpc("assign_sales_customer", {
      p_client_ref: body.clientRef, p_sales_user_id: body.salesUserId, p_expected_owner: body.expectedOwner ?? null,
    });
    if (error) return NextResponse.json({ error: error.message.includes("SALES_ASSIGNMENT_CONFLICT") ? "SALES_ASSIGNMENT_CONFLICT" : "ASSIGNMENT_FAILED" }, { status: error.message.includes("SALES_ASSIGNMENT_CONFLICT") ? 409 : 400 });
    return NextResponse.json({ id: data });
  } catch (error) { return salesRouteError(error); }
}
