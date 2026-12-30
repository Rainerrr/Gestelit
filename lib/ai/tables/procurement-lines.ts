import { normalizedLines } from "@/lib/data/purchase-ledger";
import { createServiceSupabase } from "@/lib/supabase/client";

/**
 * Supplier-invoice LINES for the AI purchase table (B5). Reads the RPC
 * public.get_procurement_invoice_lines (same Hebrew-tolerant matching as the
 * procurement screen, capped with a truncated flag). Read-only. RPC contract
 * (migration 20261211121000): empty search_terms = no filter; supplier_code is
 * numeric (anything else matches nothing); row_limit is clamped to 1-5000;
 * from > to or a range over 3660 days returns no lines; ordered by invoice_at desc.
 */
export type ProcurementInvoiceLine = {
  invoice_at: string | null;
  invoice_no: string | null;
  supplier_code: string | null;
  supplier_name: string | null;
  item_code: string | null;
  item_name: string | null;
  unit: string | null;
  quantity: number | null;
  unit_price: number | null;
  line_amount: number | null;
  currency: string | null;
};
export type ProcurementInvoiceLinesResult = {
  lines: ProcurementInvoiceLine[];
  total_count: number;
  truncated: boolean;
};

// supplier_code and invoice_no arrive as JSON numbers; names as strings.
const text = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? String(value)
  : typeof value === "string" && value.trim() ? value.trim()
  : null;
/** invoice_at is a timestamptz string: keep the business date in Israel, not the UTC date. */
export function israelBusinessDate(value: unknown): string | null {
  const raw = text(value);
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const parsed = Date.parse(raw.replace(" ", "T"));
  if (!Number.isFinite(parsed)) return raw.slice(0, 10);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(parsed));
}
const number = (value: unknown) => {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

export function normalizeProcurementLines(data: unknown): ProcurementInvoiceLinesResult {
  if (!data || typeof data !== "object" || !Array.isArray((data as { lines?: unknown }).lines))
    throw new Error("AI_TABLE_SOURCE_UNAVAILABLE");
  const raw = data as { lines: unknown[]; total_count?: unknown; truncated?: unknown };
  const lines = raw.lines.flatMap((line) => {
    if (!line || typeof line !== "object") return [];
    const row = line as Record<string, unknown>;
    return [{
      invoice_at: israelBusinessDate(row.invoice_at),
      invoice_no: text(row.invoice_no),
      supplier_code: text(row.supplier_code),
      supplier_name: text(row.supplier_name),
      item_code: text(row.item_code),
      item_name: text(row.item_name),
      unit: text(row.unit),
      quantity: number(row.quantity),
      unit_price: number(row.unit_price),
      line_amount: number(row.line_amount),
      currency: text(row.currency),
    }];
  });
  const total = number(raw.total_count);
  return { lines, total_count: total ?? lines.length, truncated: raw.truncated === true };
}

export async function fetchProcurementInvoiceLines(
  params: { dateFrom: string; dateTo: string; searchTerms: string[]; supplierCode: string | null; rowLimit: number },
  signal?: AbortSignal,
): Promise<ProcurementInvoiceLinesResult> {
  const timeout = AbortSignal.timeout(20000);
  const { data, error } = await createServiceSupabase()
    .rpc("get_procurement_invoice_lines", {
      date_from: params.dateFrom,
      date_to: params.dateTo,
      search_terms: params.searchTerms,
      supplier_code: params.supplierCode,
      row_limit: params.rowLimit,
    })
    .abortSignal(signal ? AbortSignal.any([signal, timeout]) : timeout);
  if (error) throw new Error(error.code === "57014" ? "AI_TABLE_SOURCE_TIMEOUT" : "AI_TABLE_SOURCE_UNAVAILABLE");
  return normalizeProcurementLines({...data,lines:await normalizedLines(data.lines,params.dateFrom,params.dateTo)});
}
