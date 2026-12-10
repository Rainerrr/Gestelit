import { createServiceSupabase } from "@/lib/supabase/client";
import type { SalesViewScope } from "@/lib/sales/scope";

export type SalesMonthInvoicedRow = { currency: string; total_amount: number | null; invoice_count: number };

export type SalesMonthInvoiced = {
  month: string;
  basis: "invoice_date";
  scope: SalesViewScope;
  rows: SalesMonthInvoicedRow[];
  missing_amount_count: number;
  coverage_from: string | null;
  latest_sync: string | null;
  /** No cost basis is synced, so profit is never estimated. */
  profitability: "unavailable";
};

/** Rows sorted with ILS first, then by currency code; never summed across currencies. */
export function orderInvoicedRows(rows: SalesMonthInvoicedRow[]): SalesMonthInvoicedRow[] {
  return [...rows].sort((left, right) =>
    (left.currency === "ILS" ? -1 : right.currency === "ILS" ? 1 : 0)
    || (left.currency === "UNKNOWN" ? 1 : right.currency === "UNKNOWN" ? -1 : 0)
    || left.currency.localeCompare(right.currency));
}

export async function fetchSalesMonthInvoiced(input: { salesUserId: string; monthStart: string; scope: SalesViewScope }): Promise<SalesMonthInvoiced> {
  const { data, error } = await createServiceSupabase().rpc("get_sales_month_invoiced", {
    viewer_id: input.salesUserId,
    month_start: input.monthStart,
    requested_scope: input.scope,
  });
  if (error) {
    if (error.message?.includes("SALES_KPI_SCOPE_FORBIDDEN")) throw new Error("SALES_FORBIDDEN");
    throw new Error("SALES_KPI_FAILED");
  }
  const value = (data ?? {}) as Partial<SalesMonthInvoiced>;
  return {
    month: String(value.month ?? input.monthStart.slice(0, 7)),
    basis: "invoice_date",
    scope: value.scope === "team" ? "team" : "personal",
    rows: orderInvoicedRows(Array.isArray(value.rows) ? value.rows.map((row) => ({
      currency: String(row.currency ?? "UNKNOWN"),
      total_amount: row.total_amount == null ? null : Number(row.total_amount),
      invoice_count: Number(row.invoice_count ?? 0),
    })) : []),
    missing_amount_count: Number(value.missing_amount_count ?? 0),
    coverage_from: value.coverage_from ?? null,
    latest_sync: value.latest_sync ?? null,
    profitability: "unavailable",
  };
}
