import {sourceQuality} from "./purchase-quality";
import { normalizedLines, checkedAnalysis } from "./purchase-ledger";
import { cachedBinaKey } from "@/lib/server/bina-cache";
import {describeRowTimestamps} from "@/lib/ai/query/row-timestamps";
import { createServiceSupabase } from "@/lib/supabase/client";
import { compactDate } from "@/lib/calendar";
import { resolveProcurementRange } from "@/lib/procurement/range";
import { parseSupplierRoleFilter, type SupplierRole } from "@/lib/procurement/supplier-roles";
import { isLatinOnlyQuery, qwertyToHebrew } from "@/lib/search/hebrew";
function validProcurementRange(from: string, to: string) {
  return Boolean(compactDate(from) && compactDate(to) && from <= to && Date.parse(to) - Date.parse(from) <= 3660 * 86400000);
}
export async function fetchProcurementAnalysis(
  input: { from?: string; to?: string; search?: string; supplierCode?: number; supplierRole?: SupplierRole | "unassigned" } = {},
) {
  const range = resolveProcurementRange(input);
  const { from, to } = range;
  if (!validProcurementRange(from, to)) throw Error("INVALID_DATE_RANGE");
  const supplierCode = input.supplierCode;
  if (supplierCode !== undefined && (!Number.isInteger(supplierCode) || supplierCode <= 0)) throw Error("INVALID_SUPPLIER_CODE");
  const supplierRole = parseSupplierRoleFilter(input.supplierRole);
  const search = (input.search ?? "").trim().slice(0, 150);
  // Shared by the admin screen and AI; no user-scoped sales data is cached here.
  return cachedBinaKey(`bina:procurement:${JSON.stringify([from, to, search, supplierCode ?? null, supplierRole ?? null])}`, async () => {
    const run = async (searchText: string) => {
      const { data, error } = await createServiceSupabase().rpc("get_procurement_analysis", {
        date_from: from, date_to: to, search_text: searchText,
        filter_supplier_code: supplierCode ?? null, filter_supplier_role: supplierRole ?? null,
      }).abortSignal(AbortSignal.timeout(20000));
      if (error || !data) throw Error("PROCUREMENT_UNAVAILABLE");
      return data;
    };
    const matchedLines = (result: unknown) => Number((result as { coverage?: { matchedInvoiceLines?: number } }).coverage?.matchedInvoiceLines ?? 0);
    // The SQL search is Hebrew-tolerant already (spelling variants, as a fallback when nothing matches plainly).
    // A Latin-only search that matched nothing is retried as Hebrew typed on an English keyboard ("ndhr" → "גיר").
    let data = await run(search);
    let keyboardLayoutSearch: string | null = null;
    if (search && isLatinOnlyQuery(search) && matchedLines(data) === 0) {
      const mapped = qwertyToHebrew(search);
      const retry = await run(mapped);
      if (matchedLines(retry) > 0) { data = retry; keyboardLayoutSearch = mapped; }
    }
    data = await checkedAnalysis(data,from,to,keyboardLayoutSearch??search,supplierCode);
    return Object.assign(describeRowTimestamps(data), {
      appliedFilters: { from, to, search, ...(keyboardLayoutSearch ? { keyboardLayoutSearch } : {}), ...(supplierCode ? { supplierCode } : {}), ...(supplierRole ? { supplierRole } : {}) },
      range,
      countScope: "sourceRows and all coverage counts apply ONLY to appliedFilters. A specific item/supplier search is not a total for the whole screen or company.",
      lineCountMeaning: "coverage.matchedInvoiceLines is the count BEFORE annotation exclusion. sourceRows is the included purchase count AFTER exclusion. matchedInvoiceLines = sourceRows + coverage.excludedNonFinancialLines. This expected difference is NOT a discrepancy, sync gap or lost purchases.",
      invoiceCountMeaning: "invoice_count / invoiceCount = distinct supplier invoices (invoice number + work year + supplier). line_count and sourceRows count invoice LINES, never invoices.",
      queryRetrievedAt: new Date().toISOString(), cacheMaxAgeSeconds: 60 });
  });
}
export type ProcurementInvoiceLine = {
  invoice_at: string | null;
  invoice_no: number | null;
  supplier_code: number | null;
  supplier_name: string | null;
  item_code: string | null;
  item_name: string | null;
  unit: string | null;
  quantity: number | null;
  unit_price: number | null;
  line_amount: number | null;
  currency: string;
};
export type ProcurementInvoiceLines = { lines: ProcurementInvoiceLine[]; total_count: number; truncated: boolean };
/** The screen's detail table cap (B3); the Excel export asks for more. The RPC clamps to 1..5000. */
export const PROCUREMENT_LINES_SCREEN_LIMIT = 2000;
export const PROCUREMENT_LINES_EXPORT_LIMIT = 5000;
/**
 * B3: matched supplier-invoice lines, newest first (RPC get_procurement_invoice_lines). Terms are OR-ed;
 * each term matches exactly like the analysis search (plain substring, Hebrew-tolerant key as fallback).
 */
export async function fetchProcurementInvoiceLines(
  input: { from?: string; to?: string; searchTerms?: string[]; supplierCode?: number; rowLimit?: number } = {},
): Promise<ProcurementInvoiceLines> {
  const { from, to } = resolveProcurementRange(input);
  if (!validProcurementRange(from, to)) throw Error("INVALID_DATE_RANGE");
  const supplierCode = input.supplierCode;
  if (supplierCode !== undefined && (!Number.isInteger(supplierCode) || supplierCode <= 0)) throw Error("INVALID_SUPPLIER_CODE");
  const terms = [...new Set((input.searchTerms ?? []).map((term) => term.trim().slice(0, 150)).filter(Boolean))].slice(0, 20);
  const rowLimit = Math.min(Math.max(Math.trunc(input.rowLimit ?? PROCUREMENT_LINES_SCREEN_LIMIT), 1), PROCUREMENT_LINES_EXPORT_LIMIT);
  return cachedBinaKey(`bina:procurement-lines:${JSON.stringify([from, to, terms, supplierCode ?? null, rowLimit])}`, async () => {
    const { data, error } = await createServiceSupabase().rpc("get_procurement_invoice_lines", {
      date_from: from, date_to: to, search_terms: terms.length ? terms : null,
      supplier_code: supplierCode === undefined ? null : String(supplierCode), row_limit: rowLimit,
    }).abortSignal(AbortSignal.timeout(20000));
    if (error || !data) throw Error("PROCUREMENT_LINES_UNAVAILABLE");
    return {...data,lines:await normalizedLines(data.lines,from,to)} as ProcurementInvoiceLines;
  });
}
/**
 * The procurement screen and its Excel export: the analysis plus, when a search is set (or for the
 * export), the matching invoice lines. Lines use the same effective search as the analysis, including
 * its keyboard-layout retry ("ndhr" → "גיר").
 */
export async function fetchProcurementScreen(
  input: { from?: string; to?: string; search?: string },
  options: { includeLines: "when_searching" | "always"; rowLimit?: number },
) {
  const search = (input.search ?? "").trim();
  const wantLines = options.includeLines === "always" || search.length > 0;
  const linesFor = (term: string) => fetchProcurementInvoiceLines({ from: input.from, to: input.to, searchTerms: term ? [term] : [], rowLimit: options.rowLimit });
  const [analysis, firstLines] = await Promise.all([fetchProcurementAnalysis(input), wantLines ? linesFor(search) : Promise.resolve(null)]);
  const mapped = (analysis.appliedFilters as { keyboardLayoutSearch?: string }).keyboardLayoutSearch;
  const invoiceLines = wantLines && mapped ? await linesFor(mapped) : firstLines;
  return { ...analysis, invoiceLines };
}
export type ProcurementCheckMeasure =
  | { status: "measured"; missing: number; total: number; pct: number | null }
  | { status: "not_mapped" | "not_on_grain" };
export type ProcurementCheckGrain = {
  grain: string;
  grainLabel: string;
  sourceTables: string[];
  status: "synced" | "synced_unmapped" | "not_synced";
  rows: number | null;
  undatedRows: number | null;
  dateFilterApplied: boolean;
  searchApplied: string;
  firstDate: string | null;
  lastDate: string | null;
  latestSync: string | null;
  recentWindowSample: boolean | null;
  knownGap: string | null;
  missing: Record<"unit" | "quantity" | "supplier" | "date" | "currency", ProcurementCheckMeasure>;
};
export type ProcurementDataCheck = {
  from: string;
  to: string;
  search: string;
  valid: boolean;
  generatedAt: string;
  rules: Record<string, string>;
  grains: ProcurementCheckGrain[];
};
/** Plan 3.1 (R3): deterministic coverage per grain, shared by the screen button and the AI tool. */
export async function fetchProcurementDataCheck(input: { from?: string; to?: string; search?: string } = {}) {
  const range = resolveProcurementRange(input);
  const { from, to } = range;
  if (!validProcurementRange(from, to)) throw Error("INVALID_DATE_RANGE");
  const search = (input.search ?? "").trim().slice(0, 150);
  return cachedBinaKey(`bina:procurement-check:${JSON.stringify([from, to, search])}`, async () => {
    if(createServiceSupabase().storage){
      return {from,to,search,valid:true,range,appliedFilters:{from,to,search},generatedAt:new Date().toISOString(),rules:{scope:"Matched business lines only. No annotations or ambiguous headers. Includes calculated units."},grains:await sourceQuality(from,to,search)}
    }
    const { data, error } = await createServiceSupabase().rpc("get_procurement_data_check", {
      date_from: from, date_to: to, search_text: search,
    }).abortSignal(AbortSignal.timeout(20000));
    if (error || !data) throw Error("PROCUREMENT_CHECK_UNAVAILABLE");
    return { ...(data as ProcurementDataCheck), range, appliedFilters: { from, to, search } };
  });
}
export function validateOperationTask(body: Record<string, unknown>) {
  const title = String(body.title ?? "").trim();
  const status = String(body.status ?? "open"),
    category = String(body.category ?? "management");
  const due = body.due_date ? String(body.due_date) : null;
  if (
    title.length < 2 ||
    title.length > 200 ||
    !["open", "in_progress", "done", "cancelled"].includes(status) ||
    !["management", "purchasing", "maintenance", "sales"].includes(category) ||
    (due && !compactDate(due))
  )
    throw Error("INVALID_TASK");
  return {
    title,
    status,
    category,
    due_date: due,
    description: String(body.description ?? "").slice(0, 5000),
    owner_name: String(body.owner_name ?? "")
      .trim()
      .slice(0, 150),
  };
}
export function validateSupplierCapability(body: Record<string, unknown>) {
  const supplier_code = Number(body.supplier_code),
    service_name = String(body.service_name ?? "").trim(),
    unit = String(body.unit ?? "").trim(),
    currency = String(body.currency ?? "UNKNOWN");
  const unit_price =
    body.unit_price == null || body.unit_price === ""
      ? null
      : Number(body.unit_price);
  const valid_from = String(
      body.valid_from ?? new Date().toISOString().slice(0, 10),
    ),
    valid_until = body.valid_until ? String(body.valid_until) : null;
  if (
    !Number.isInteger(supplier_code) ||
    supplier_code <= 0 ||
    service_name.length < 2 ||
    service_name.length > 200 ||
    !unit ||
    unit.length > 80 ||
    !["ILS", "USD", "EUR", "GBP", "UNKNOWN"].includes(currency) ||
    (unit_price !== null && (!Number.isFinite(unit_price) || unit_price < 0)) ||
    ![valid_from, ...(valid_until ? [valid_until] : [])].every((d) =>
      compactDate(d),
    ) ||
    (valid_until && valid_until < valid_from)
  )
    throw Error("INVALID_CAPABILITY");
  return {
    supplier_code,
    service_name,
    unit,
    currency,
    unit_price,
    valid_from,
    valid_until,
    notes: String(body.notes ?? "").slice(0, 5000),
    is_active: body.is_active !== false,
  };
}

export function procurementSearchFeedback(search: string) {
  return /\s(?:OR|AND)\s|\|/i.test(search) ? {
    error: "INVALID_LITERAL_SEARCH",
    hint: "search is one literal substring, not Boolean/SQL syntax. Retry with a single source-language term such as נייר; do not interpret this validation failure as zero matching records.",
  } : null;
}
