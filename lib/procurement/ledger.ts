/**
 * רכש (admin spec §5.12, §6.3): types and pure roll-ups for Hila's ledger. Client-safe, no React.
 *
 * Source: GET /api/admin/operations?view=procurement (RPC get_procurement_analysis + get_procurement_invoice_lines).
 * The server search matches item code, item name AND supplier name together. The "search in" selector narrows that
 * on the client: פריט keeps only lines whose item matched (so "למינציה" drops a cardboard line bought from
 * "נוי למינציה"), ספק only supplier matches, חשבונית matches the invoice number. "הכל" keeps every server match
 * and marks the lines that matched by supplier name only ("התאמה לפי ספק", spec §4.7).
 */
import { buildHeSearchTerms, heMatchTier, type HeSearchTerms } from "@/lib/search/hebrew";
import type { SupplierRole } from "@/lib/procurement/supplier-roles";

export type ProcurementLine = {
  invoice_at: string | null;
  invoice_no: number | string | null;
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

export type ServerSupplierRow = {
  supplier_code: number | null;
  supplier_name: string | null;
  supplier_role: SupplierRole | null;
  origin_region: string | null;
  currency: string;
  invoice_count: number;
  line_count: number;
  line_amount: number | null;
};

export type ServerItemRow = {
  item_code: string | null;
  item_name: string | null;
  unit: string | null;
  currency: string;
  invoice_count: number;
  line_count: number;
  quantity: number | null;
  line_amount: number | null;
  supplier_count: number;
  last_invoice_date?: string | null;
};

export type ServerItemSupplierRow = {
  item_code: string | null;
  item_name: string | null;
  unit: string | null;
  currency: string;
  supplier_code: number | null;
  supplier_name: string | null;
  supplier_role: SupplierRole | null;
  invoice_count: number;
  line_count: number;
  quantity: number | null;
  line_amount: number | null;
};

export type ServerQuarterRow = {
  quarter: string;
  item_code: string | null;
  item_name: string | null;
  unit: string | null;
  currency: string;
  supplier_code: number | null;
  supplier_name: string | null;
  supplier_role: SupplierRole | null;
  line_count: number;
  quantity: number | null;
  line_amount: number | null;
  weighted_unit_price: number | null;
};

export type ProcurementReport = {
  from: string;
  to: string;
  sourceRows: number;
  invoiceCount?: number;
  latestSync?: string | null;
  /** The API renames the RPC's latestSync (newest synced_at among the matched rows) to this. */
  latestRecordTimestamp?: string | null;
  quarters: ServerQuarterRow[];
  quartersTruncated?: boolean;
  items?: ServerItemRow[];
  itemsTruncated?: boolean;
  itemSuppliers?: ServerItemSupplierRow[];
  suppliers: ServerSupplierRow[];
  suppliersTruncated?: boolean;
  coverage: {
    verifiedAt?: string;
    unknownUnitLines: number;
    unknownCurrencyLines: number;
    unassignedRoleSuppliers?: number;
    excludedNonFinancialLines?: number;
    matchedInvoiceLines?: number;
  };
  appliedFilters?: { search?: string; keyboardLayoutSearch?: string };
  invoiceLines?: { lines: ProcurementLine[]; total_count: number; truncated: boolean } | null;
};

export type SearchField = "item" | "supplier" | "invoice" | "all";
export const SEARCH_FIELDS: readonly SearchField[] = ["item", "supplier", "invoice", "all"];
export const SEARCH_FIELD_LABELS: Record<SearchField, string> = { item: "פריט", supplier: "ספק", invoice: "חשבונית", all: "הכל" };

export type GroupBy = "lines" | "supplier" | "item" | "quarter";
export const GROUPS: readonly GroupBy[] = ["lines", "supplier", "item", "quarter"];
export const GROUP_LABELS: Record<GroupBy, string> = { lines: "שורות", supplier: "ספק", item: "פריט", quarter: "רבעון" };

export type QualityFlag = "nounit" | "nocurrency";
export const QUALITY_FLAGS: readonly QualityFlag[] = ["nounit", "nocurrency"];
export const QUALITY_FLAG_LABELS: Record<QualityFlag, string> = { nounit: "ללא יחידה", nocurrency: "ללא מטבע" };

export type SupplierTypeFilter = SupplierRole | "unassigned";

export const CURRENCY_WORDS: Record<string, string> = { ILS: "ש״ח", USD: "דולר", EUR: "אירו", GBP: "ליש״ט", CNY: "יואן", UNKNOWN: "לא ידוע" };
export const currencyWord = (currency: string | null | undefined) => CURRENCY_WORDS[currency ?? "UNKNOWN"] ?? currency ?? "לא ידוע";
export const isKnownCurrency = (currency: string | null | undefined) => Boolean(currency) && currency !== "UNKNOWN";

/* ---------- Line matching ---------- */

export type MatchedLine = ProcurementLine & {
  /** Stable key within one result. */
  key: string;
  /** The line matched the search only through the supplier name. */
  supplierOnly: boolean;
};

const text = (value: unknown) => (value === null || value === undefined ? "" : String(value));
const tierOf = (values: unknown[], terms: HeSearchTerms) =>
  values.reduce<number>((best, value) => {
    const tier = heMatchTier(text(value), terms);
    return tier >= 0 && (best < 0 || tier < best) ? tier : best;
  }, -1);

/**
 * Applies the "search in" field to the server's matches. `effectiveSearch` is what the server actually searched
 * (the keyboard-layout retry may have replaced the typed text).
 */
export function matchLines(lines: ProcurementLine[], options: { q: string; field: SearchField; effectiveSearch?: string | null }): MatchedLine[] {
  const q = options.q.trim();
  const keyed = lines.map((line, index) => ({ ...line, key: `${text(line.invoice_no)}|${text(line.supplier_code)}|${index}`, supplierOnly: false }));
  if (!q) return keyed;
  if (options.field === "invoice") {
    const needle = q.replace(/\s+/g, "");
    return keyed.filter((line) => text(line.invoice_no).includes(needle));
  }
  const terms = buildHeSearchTerms(options.effectiveSearch?.trim() || q);
  if (!terms) return keyed;
  const out: MatchedLine[] = [];
  for (const line of keyed) {
    const item = tierOf([line.item_code, line.item_name], terms);
    const supplier = tierOf([line.supplier_name, line.supplier_code], terms);
    if (options.field === "item" && item < 0) continue;
    if (options.field === "supplier" && supplier < 0) continue;
    out.push({ ...line, supplierOnly: item < 0 && supplier >= 0 });
  }
  return out;
}

/** Lines the "פריט" field hides because only the supplier name matched (for the footnote link). */
export function supplierOnlyCount(lines: ProcurementLine[], q: string, effectiveSearch?: string | null) {
  if (!q.trim()) return 0;
  return matchLines(lines, { q, field: "all", effectiveSearch }).filter((line) => line.supplierOnly).length;
}

export type LineFilters = {
  supplier?: number | null;
  type?: SupplierTypeFilter | null;
  flag?: QualityFlag | null;
  roleOf: (supplierCode: number | null) => SupplierRole | null;
};

export function filterLines<L extends ProcurementLine>(lines: L[], filters: LineFilters): L[] {
  return lines.filter((line) => {
    if (filters.supplier && line.supplier_code !== filters.supplier) return false;
    if (filters.type) {
      const role = filters.roleOf(line.supplier_code);
      if (filters.type === "unassigned" ? role !== null : role !== filters.type) return false;
    }
    if (filters.flag === "nounit" && line.unit) return false;
    if (filters.flag === "nocurrency" && isKnownCurrency(line.currency)) return false;
    return true;
  });
}

/* ---------- Sums that never cross currencies or units (R7) ---------- */

export type CurrencyTotals = Array<{ currency: string; amount: number }>;

export function totalsByCurrency<R>(rows: R[], amount: (row: R) => number | null | undefined, currency: (row: R) => string): CurrencyTotals {
  const map = new Map<string, number>();
  for (const row of rows) {
    const value = amount(row);
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    const key = currency(row) || "UNKNOWN";
    map.set(key, (map.get(key) ?? 0) + value);
  }
  return [...map.entries()]
    .map(([key, value]) => ({ currency: key, amount: value }))
    .sort((a, b) => (a.currency === "ILS" ? -1 : b.currency === "ILS" ? 1 : Math.abs(b.amount) - Math.abs(a.amount)));
}

/** The one value all rows share, or null when they differ (or all are empty). */
export function single<R>(rows: R[], pick: (row: R) => string | null | undefined): string | null {
  let seen: string | null | undefined;
  for (const row of rows) {
    const value = pick(row) ?? null;
    if (seen === undefined) seen = value;
    else if (seen !== value) return null;
  }
  return seen ?? null;
}

const yearOf = (iso: string | null) => {
  if (!iso) return "";
  const day = israelDay(iso);
  return day ? day.slice(0, 4) : "";
};

/** Distinct supplier invoices among lines (number + supplier + invoice year; BINA numbers restart per year). */
export function invoiceCount(lines: ProcurementLine[]) {
  return new Set(lines.map((line) => `${text(line.invoice_no)}|${text(line.supplier_code)}|${yearOf(line.invoice_at)}`)).size;
}

/** Israel calendar day "YYYY-MM-DD" of a timestamp (null when invalid). */
export function israelDay(value: string | null | undefined): string | null {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

/** "2026-10-01" (quarter start) for a timestamp. */
export function quarterOf(value: string | null | undefined): string | null {
  const day = israelDay(value);
  if (!day) return null;
  const month = Number(day.slice(5, 7));
  return `${day.slice(0, 4)}-${String(Math.floor((month - 1) / 3) * 3 + 1).padStart(2, "0")}-01`;
}

/** "רבעון 4 2026" (short, column header) and "רבעון רביעי 2026" (tooltip). */
const ORDINALS = ["ראשון", "שני", "שלישי", "רביעי"];
export function quarterShort(quarter: string) {
  const month = Number(quarter.slice(5, 7));
  return `רבעון ${Math.floor((month - 1) / 3) + 1} ${quarter.slice(0, 4)}`;
}
export function quarterLong(quarter: string) {
  const month = Number(quarter.slice(5, 7));
  return `רבעון ${ORDINALS[Math.floor((month - 1) / 3)]} ${quarter.slice(0, 4)}`;
}

/* ---------- Group by ספק ---------- */

export type SupplierAgg = {
  key: string;
  supplier_code: number | null;
  supplier_name: string;
  role: SupplierRole | null;
  origin: string | null;
  invoices: number;
  lines: number;
  /** ILS amount (other currencies in `other`). */
  amount: number | null;
  other: CurrencyTotals;
  share: number | null;
  lastInvoice: string | null;
};

const withShare = <R extends { amount: number | null; share: number | null }>(rows: R[]) => {
  const total = rows.reduce((sum, row) => sum + (row.amount ?? 0), 0);
  return rows.map((row) => ({ ...row, share: total > 0 && row.amount !== null ? (row.amount / total) * 100 : null }));
};

/** From matched lines (exact for the filtered view). */
export function suppliersFromLines(lines: ProcurementLine[], roleOf: (code: number | null) => SupplierRole | null, originOf: (code: number | null) => string | null): SupplierAgg[] {
  const map = new Map<string, { rows: ProcurementLine[] }>();
  for (const line of lines) {
    const key = text(line.supplier_code ?? line.supplier_name);
    const entry = map.get(key) ?? { rows: [] };
    entry.rows.push(line);
    map.set(key, entry);
  }
  const rows = [...map.entries()].map(([key, { rows: group }]) => {
    const totals = totalsByCurrency(group, (row) => row.line_amount, (row) => row.currency);
    const ils = totals.find((total) => total.currency === "ILS");
    const code = group[0].supplier_code;
    return {
      key,
      supplier_code: code,
      supplier_name: group[0].supplier_name ?? text(code),
      role: roleOf(code),
      origin: originOf(code),
      invoices: invoiceCount(group),
      lines: group.length,
      amount: ils ? ils.amount : null,
      other: totals.filter((total) => total.currency !== "ILS"),
      share: null,
      lastInvoice: group.reduce<string | null>((latest, row) => (row.invoice_at && (!latest || row.invoice_at > latest) ? row.invoice_at : latest), null),
    };
  });
  return withShare(rows).sort((a, b) => (b.amount ?? -1) - (a.amount ?? -1));
}

/** Every currency of a supplier roll-up: the ILS `amount` plus `other`, never added together (the totals row). */
export function supplierAggTotals(rows: SupplierAgg[]): CurrencyTotals {
  const flat = rows.flatMap((row) => [...(row.amount === null ? [] : [{ currency: "ILS", amount: row.amount }]), ...row.other]);
  return totalsByCurrency(flat, (row) => row.amount, (row) => row.currency);
}

/**
 * From the server roll-up (whole range, every match); the last invoice comes from the loaded lines when present.
 * The roll-up has one row per supplier AND currency, so an invoice with an ILS and a USD line sits in two rows. When
 * the loaded lines are the complete set (`linesComplete`), invoices are counted from them (distinct number + supplier
 * + year, the same rule as the ledger's figure). Otherwise the per-currency counts are summed, an upper bound.
 */
export function suppliersFromServer(rows: ServerSupplierRow[], lines: ProcurementLine[], options: { linesComplete?: boolean } = {}): SupplierAgg[] {
  const lastByCode = new Map<string, string>();
  const linesByCode = new Map<string, ProcurementLine[]>();
  for (const line of lines) {
    const key = text(line.supplier_code);
    if (line.invoice_at && (!lastByCode.has(key) || line.invoice_at > (lastByCode.get(key) ?? ""))) lastByCode.set(key, line.invoice_at);
    linesByCode.set(key, [...(linesByCode.get(key) ?? []), line]);
  }
  const map = new Map<string, ServerSupplierRow[]>();
  for (const row of rows) {
    const key = text(row.supplier_code ?? row.supplier_name);
    map.set(key, [...(map.get(key) ?? []), row]);
  }
  const out = [...map.entries()].map(([key, group]) => {
    const totals = totalsByCurrency(group, (row) => row.line_amount, (row) => row.currency);
    const ils = totals.find((total) => total.currency === "ILS");
    return {
      key,
      supplier_code: group[0].supplier_code,
      supplier_name: group[0].supplier_name ?? text(group[0].supplier_code),
      role: group[0].supplier_role ?? null,
      origin: group[0].origin_region ?? null,
      invoices: options.linesComplete && linesByCode.has(text(group[0].supplier_code))
        ? invoiceCount(linesByCode.get(text(group[0].supplier_code)) ?? [])
        : group.reduce((sum, row) => sum + (row.invoice_count ?? 0), 0),
      lines: group.reduce((sum, row) => sum + (row.line_count ?? 0), 0),
      amount: ils ? ils.amount : null,
      other: totals.filter((total) => total.currency !== "ILS"),
      share: null,
      lastInvoice: lastByCode.get(text(group[0].supplier_code)) ?? null,
    };
  });
  return withShare(out).sort((a, b) => (b.amount ?? -1) - (a.amount ?? -1));
}

/* ---------- Group by פריט ---------- */

export type ItemAgg = {
  key: string;
  item_code: string | null;
  item_name: string | null;
  unit: string | null;
  currency: string;
  lines: number;
  suppliers: number;
  quantity: number | null;
  amount: number | null;
  /** Σ amount / Σ quantity over positive lines with a price. */
  avgPrice: number | null;
  lastPrice: number | null;
  lastDate: string | null;
};

const itemKey = (row: { item_code: string | null; item_name: string | null; unit: string | null; currency: string }) =>
  `${text(row.item_code)}|${text(row.item_name)}|${text(row.unit)}|${row.currency}`;

/** Latest unit price per item key from lines (lines arrive newest first, but sort to be safe). */
function lastPrices(lines: ProcurementLine[]) {
  const out = new Map<string, { price: number; date: string | null }>();
  const sorted = [...lines].sort((a, b) => text(b.invoice_at).localeCompare(text(a.invoice_at)));
  for (const line of sorted) {
    const key = itemKey(line);
    if (out.has(key) || line.unit_price === null || !(line.unit_price > 0) || !(Number(line.quantity) > 0)) continue;
    out.set(key, { price: line.unit_price, date: line.invoice_at });
  }
  return out;
}

export function itemsFromLines(lines: ProcurementLine[]): ItemAgg[] {
  const map = new Map<string, ProcurementLine[]>();
  for (const line of lines) map.set(itemKey(line), [...(map.get(itemKey(line)) ?? []), line]);
  const last = lastPrices(lines);
  return [...map.entries()].map(([key, group]) => {
    const priced = group.filter((row) => Number(row.quantity) > 0 && Number(row.unit_price) > 0);
    const pricedQty = priced.reduce((sum, row) => sum + Number(row.quantity), 0);
    const quantities = group.filter((row) => typeof row.quantity === "number");
    const amounts = group.filter((row) => typeof row.line_amount === "number");
    return {
      key,
      item_code: group[0].item_code,
      item_name: group[0].item_name,
      unit: group[0].unit,
      currency: group[0].currency,
      lines: group.length,
      suppliers: new Set(group.map((row) => text(row.supplier_code))).size,
      quantity: quantities.length && group[0].unit ? quantities.reduce((sum, row) => sum + Number(row.quantity), 0) : null,
      amount: amounts.length ? amounts.reduce((sum, row) => sum + Number(row.line_amount), 0) : null,
      avgPrice: pricedQty > 0 ? priced.reduce((sum, row) => sum + Number(row.unit_price) * Number(row.quantity), 0) / pricedQty : null,
      lastPrice: last.get(key)?.price ?? null,
      lastDate: last.get(key)?.date ?? null,
    };
  }).sort((a, b) => (b.amount ?? -1) - (a.amount ?? -1));
}

export function itemsFromServer(rows: ServerItemRow[], quarters: ServerQuarterRow[], lines: ProcurementLine[]): ItemAgg[] {
  const last = lastPrices(lines);
  // Weighted price over the whole range from the quarter rows (they carry the positive-line weighted price).
  const weighted = new Map<string, { value: number; qty: number }>();
  for (const row of quarters) {
    if (row.weighted_unit_price === null || !(Number(row.quantity) > 0)) continue;
    const key = itemKey(row);
    const entry = weighted.get(key) ?? { value: 0, qty: 0 };
    entry.value += row.weighted_unit_price * Number(row.quantity);
    entry.qty += Number(row.quantity);
    weighted.set(key, entry);
  }
  return rows.map((row) => {
    const key = itemKey(row);
    const w = weighted.get(key);
    return {
      key,
      item_code: row.item_code,
      item_name: row.item_name,
      unit: row.unit,
      currency: row.currency,
      lines: row.line_count,
      suppliers: row.supplier_count,
      quantity: row.unit ? row.quantity : null,
      amount: row.line_amount,
      avgPrice: w && w.qty > 0 ? w.value / w.qty : null,
      lastPrice: last.get(key)?.price ?? null,
      lastDate: last.get(key)?.date ?? null,
    };
  }).sort((a, b) => (b.amount ?? -1) - (a.amount ?? -1));
}

/* ---------- Group by רבעון (pivot item × supplier) ---------- */

export type QuarterCell = { amount: number | null; price: number | null; quantity: number | null };
export type QuarterPivotRow = {
  key: string;
  item_code: string | null;
  item_name: string | null;
  unit: string | null;
  currency: string;
  supplier_code: number | null;
  supplier_name: string | null;
  cells: Record<string, QuarterCell>;
  /** Average price change, last quarter with a price vs the one before (%). */
  priceDelta: number | null;
  amount: number | null;
  /** Average daily quantity × 91.3125 over the range (the "קצב רבעוני", replaces the forecast table). */
  quarterlyRate: number | null;
};

type QuarterInput = { quarter: string; item_code: string | null; item_name: string | null; unit: string | null; currency: string; supplier_code: number | null; supplier_name: string | null; quantity: number | null; line_amount: number | null; weighted_unit_price: number | null };

export function quarterInputsFromLines(lines: ProcurementLine[]): QuarterInput[] {
  const map = new Map<string, { base: QuarterInput; qty: number; priced: number; pricedQty: number; amount: number; hasAmount: boolean; hasQty: boolean }>();
  for (const line of lines) {
    const quarter = quarterOf(line.invoice_at);
    if (!quarter) continue;
    const key = `${quarter}|${itemKey(line)}|${text(line.supplier_code)}`;
    const entry = map.get(key) ?? {
      base: { quarter, item_code: line.item_code, item_name: line.item_name, unit: line.unit, currency: line.currency, supplier_code: line.supplier_code, supplier_name: line.supplier_name, quantity: null, line_amount: null, weighted_unit_price: null },
      qty: 0, priced: 0, pricedQty: 0, amount: 0, hasAmount: false, hasQty: false,
    };
    if (typeof line.quantity === "number") { entry.qty += line.quantity; entry.hasQty = true; }
    if (typeof line.line_amount === "number") { entry.amount += line.line_amount; entry.hasAmount = true; }
    if (Number(line.quantity) > 0 && Number(line.unit_price) > 0) {
      entry.priced += Number(line.unit_price) * Number(line.quantity);
      entry.pricedQty += Number(line.quantity);
    }
    map.set(key, entry);
  }
  return [...map.values()].map((entry) => ({
    ...entry.base,
    quantity: entry.hasQty ? entry.qty : null,
    line_amount: entry.hasAmount ? entry.amount : null,
    weighted_unit_price: entry.pricedQty > 0 ? entry.priced / entry.pricedQty : null,
  }));
}

/** Every quarter start between from and to (ascending). */
export function quartersInRange(from: string, to: string): string[] {
  const first = quarterOf(from);
  const last = quarterOf(to);
  if (!first || !last) return [];
  const out: string[] = [];
  let year = Number(first.slice(0, 4));
  let month = Number(first.slice(5, 7));
  while (`${year}-${String(month).padStart(2, "0")}-01` <= last && out.length < 48) {
    out.push(`${year}-${String(month).padStart(2, "0")}-01`);
    month += 3;
    if (month > 12) { month = 1; year += 1; }
  }
  return out;
}

export function quarterPivot(inputs: QuarterInput[], quarters: string[], range: { from: string; to: string }): QuarterPivotRow[] {
  const days = Math.max(1, Math.round((Date.parse(range.to) - Date.parse(range.from)) / 86_400_000) + 1);
  const map = new Map<string, QuarterPivotRow & { qty: number; hasQty: boolean }>();
  for (const input of inputs) {
    const key = `${itemKey(input)}|${text(input.supplier_code)}`;
    const row = map.get(key) ?? {
      key, item_code: input.item_code, item_name: input.item_name, unit: input.unit, currency: input.currency,
      supplier_code: input.supplier_code, supplier_name: input.supplier_name, cells: {}, priceDelta: null, amount: null, quarterlyRate: null,
      qty: 0, hasQty: false,
    };
    const cell = row.cells[input.quarter] ?? { amount: null, price: null, quantity: null };
    if (typeof input.line_amount === "number") cell.amount = (cell.amount ?? 0) + input.line_amount;
    if (typeof input.quantity === "number") cell.quantity = (cell.quantity ?? 0) + input.quantity;
    if (input.weighted_unit_price !== null) cell.price = input.weighted_unit_price;
    row.cells[input.quarter] = cell;
    if (typeof input.line_amount === "number") row.amount = (row.amount ?? 0) + input.line_amount;
    if (typeof input.quantity === "number" && input.quantity > 0) { row.qty += input.quantity; row.hasQty = true; }
    map.set(key, row);
  }
  return [...map.values()].map(({ qty, hasQty, ...row }) => {
    const priced = quarters.map((quarter) => row.cells[quarter]?.price ?? null).filter((price): price is number => price !== null);
    const lastTwo = priced.slice(-2);
    return {
      ...row,
      priceDelta: lastTwo.length === 2 && lastTwo[0] > 0 ? ((lastTwo[1] - lastTwo[0]) / lastTwo[0]) * 100 : null,
      quarterlyRate: hasQty && row.unit ? (qty * 91.3125) / days : null,
    };
  }).sort((a, b) => (b.amount ?? -1) - (a.amount ?? -1));
}

/** Supplier types for the filter and inline selects. */
export const SUPPLIER_TYPE_LABELS: Record<SupplierTypeFilter, string> = {
  raw_material: "ספק חומר גלם",
  subcontractor: "קבלן משנה",
  import_forwarder: "שילוח ויבוא",
  other: "אחר",
  unassigned: "לא מסווג",
};
