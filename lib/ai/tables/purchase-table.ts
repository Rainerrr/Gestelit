import { hebrewDateRange } from "@/lib/format/hebrew";
import { resolveProcurementRange } from "@/lib/procurement/range";
import type { XlsxSheet } from "@/lib/export/xlsx";
import { hebrewQuarterLabel } from "@/lib/procurement/quarter";
import type { AiTableArtifact, AiTableCell, AiTableColumn, AiTableColumnType } from "@/lib/ai/tables/types";
import { AI_TABLE_PREVIEW_ROWS } from "@/lib/ai/tables/types";
import {
  fetchProcurementInvoiceLines,
  type ProcurementInvoiceLine,
} from "@/lib/ai/tables/procurement-lines";
import { DERIVED_COLUMNS_NOTE, deriveFamily, deriveFinish, deriveGrammage, deriveSize, deriveThickness, deriveWidth } from "@/lib/ai/tables/item-derivations";
import type { XlsxDetails, XlsxWorkbookSpec } from "@/lib/export/xlsx";
import { computeTotals, singleCurrency, toXlsxColumns } from "@/lib/ai/tables/columns";

/**
 * build_purchase_table (B5): a CLOSED spec over supplier-invoice lines. The
 * model picks a preset, columns from an allowlist, a period, search terms and
 * an optional annual grouping; the server runs it, keeps the spec, and the
 * download re-runs it. Sums never cross units or currencies.
 */
export const PURCHASE_TABLE_ROW_LIMIT = 2000;
export const PURCHASE_TABLE_PRESETS = ["lamination", "paper", "custom"] as const;
export type PurchaseTablePreset = (typeof PURCHASE_TABLE_PRESETS)[number];

export const PURCHASE_COLUMNS = {
  supplier: { label: "ספק", width: 24 },
  invoice_at: { label: "תאריך חשבונית", type: "date" },
  invoice_no: { label: "מס׳ חשבונית", type: "id", width: 14 },
  item_code: { label: "קוד פריט", type: "id", width: 14 },
  item_name: { label: "תיאור", width: 42 },
  family: { label: "משפחה", derived: true, width: 16 },
  finish: { label: "גימור", derived: true, width: 12 },
  // §4.7: one "גודל/עובי" split into roll width / sheet size, thickness (micron) and weight (grammage).
  width: { label: "רוחב/מידה", derived: true, width: 12 },
  thickness: { label: "עובי (מיקרון)", type: "decimal", derived: true },
  grammage: { label: "משקל (גרם)", type: "integer", derived: true },
  size: { label: "גודל/עובי", derived: true, width: 18 },
  quantity: { label: "כמות", type: "decimal" },
  unit: { label: "יחידה", width: 10 },
  unit_price: { label: "מחיר יחידה", type: "unit_price" },
  line_amount: { label: "סכום", type: "money", sum: true },
  currency: { label: "מטבע", width: 8 },
  matched_by: { label: "התאמה", width: 14 },
} as const satisfies Record<string, { label: string; type?: AiTableColumnType; derived?: boolean; width?: number; sum?: boolean }>;
export type PurchaseColumnKey = keyof typeof PURCHASE_COLUMNS;
const COLUMN_KEYS = Object.keys(PURCHASE_COLUMNS) as PurchaseColumnKey[];
export const PURCHASE_COLUMN_LABELS = COLUMN_KEYS.map((key) => PURCHASE_COLUMNS[key].label);
// Older stored specs and model habits: "מחיר" is the unit price.
const LABEL_ALIASES: Record<string, PurchaseColumnKey> = { "מחיר": "unit_price", "מידה": "width", "רוחב": "width", "עובי": "thickness", "משקל": "grammage", "גרמז׳": "grammage" };

const PAPER_COLUMNS: PurchaseColumnKey[] = ["supplier", "invoice_at", "invoice_no", "item_code", "item_name", "family", "finish", "grammage", "width", "quantity", "unit", "unit_price", "line_amount", "currency"];
const PRESETS: Record<PurchaseTablePreset, { title: string; searchTerms: string[]; columns: PurchaseColumnKey[] }> = {
  lamination: {
    title: "רכש למינציה",
    searchTerms: ["למינציה", "laminat"],
    columns: ["supplier", "invoice_at", "invoice_no", "item_code", "item_name", "finish", "width", "thickness", "quantity", "unit", "unit_price", "line_amount", "currency"],
  },
  paper: { title: "רכש נייר", searchTerms: ["נייר", "כרומו", "מונקן", "אופסט", "בריסטול", "דופלקס", "קרטון", "paper"], columns: PAPER_COLUMNS },
  custom: { title: "רכש לפי חיפוש", searchTerms: [], columns: [...PAPER_COLUMNS.slice(0, 9), "thickness", ...PAPER_COLUMNS.slice(9), "matched_by"] },
};
// The paper preset excludes what the paper screen excludes (R6): lamination, film and non-print paper.
const PAPER_EXCLUDED_FAMILIES = new Set(["למינציה", "פילם", "לא נייר הדפסה"]);
export const PURCHASE_GROUP_BY = ["none", "item", "supplier", "item_size_supplier", "quarter", "family_year"] as const;
export type PurchaseGroupBy = Exclude<(typeof PURCHASE_GROUP_BY)[number], "none">;

export type PurchaseTableSpec = {
  v: 1;
  preset: PurchaseTablePreset;
  columns: PurchaseColumnKey[];
  date_from: string;
  date_to: string;
  range_source: ReturnType<typeof resolveProcurementRange>["source"];
  search_terms: string[];
  supplier_code: string | null;
  group_by: PurchaseGroupBy | null;
};

function invalid(hint: string): never {
  const error = new Error("AI_TABLE_SPEC_INVALID") as Error & { hint?: string };
  error.hint = hint;
  throw error;
}
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const validDay = (value: string) => {
  const parsed = new Date(`${value}T12:00:00Z`);
  return ISO_DAY.test(value) && Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
const normalizeLabel = (value: string) => value.replace(/['’`]/g, "׳").replace(/\s+/g, " ").trim();

function resolveColumn(value: unknown): PurchaseColumnKey {
  if (typeof value !== "string") invalid("columns must be strings from the allowlist");
  if ((COLUMN_KEYS as string[]).includes(value)) return value as PurchaseColumnKey;
  const label = normalizeLabel(value).replace(/\s*\*$/, "");
  const key = COLUMN_KEYS.find((candidate) => normalizeLabel(PURCHASE_COLUMNS[candidate].label) === label) ?? LABEL_ALIASES[label];
  if (!key) invalid(`unknown column ${value.slice(0, 40)}; allowed: ${PURCHASE_COLUMN_LABELS.join(", ")}`);
  return key;
}

/** Validates model arguments into a stored spec. Dates are resolved now, so a re-run is the same period. */
export function validatePurchaseTableArgs(args: Record<string, unknown>, now: Date = new Date()): PurchaseTableSpec {
  const allowed = ["preset", "columns", "date_from", "date_to", "search_terms", "supplier_code", "group_by"];
  const extra = Object.keys(args).filter((key) => !allowed.includes(key));
  if (extra.length) invalid(`unknown arguments: ${extra.join(", ").slice(0, 80)}`);
  const preset = args.preset ?? "custom";
  if (typeof preset !== "string" || !(PURCHASE_TABLE_PRESETS as readonly string[]).includes(preset)) invalid("preset must be lamination, paper or custom");
  const presetConfig = PRESETS[preset as PurchaseTablePreset];

  let columns: PurchaseColumnKey[] = presetConfig.columns;
  if (args.columns !== undefined && args.columns !== null) {
    if (!Array.isArray(args.columns) || !args.columns.length || args.columns.length > COLUMN_KEYS.length) invalid("columns must be a non-empty list from the allowlist");
    columns = [...new Set(args.columns.map(resolveColumn))];
  }

  let searchTerms: string[] = [];
  if (args.search_terms !== undefined && args.search_terms !== null) {
    if (!Array.isArray(args.search_terms) || args.search_terms.length > 8) invalid("search_terms must be a list of at most 8 terms");
    searchTerms = [...new Set(args.search_terms.map((term) => {
      if (typeof term !== "string") invalid("search terms must be strings");
      const clean = term.replace(/\s+/g, " ").trim();
      if (clean.length < 2 || clean.length > 60) invalid("each search term must be 2-60 characters");
      return clean;
    }))];
  }
  if (!searchTerms.length) searchTerms = presetConfig.searchTerms;

  let supplierCode: string | null = null;
  if (args.supplier_code !== undefined && args.supplier_code !== null && args.supplier_code !== "") {
    // The RPC matches numeric supplier codes only.
    const code = typeof args.supplier_code === "number" ? String(args.supplier_code) : args.supplier_code;
    if (typeof code !== "string" || !/^\d{1,12}$/.test(code.trim())) invalid("supplier_code must be a numeric BINA supplier code");
    supplierCode = code.trim();
  }
  if (!searchTerms.length && !supplierCode) invalid("a custom table needs search_terms or supplier_code");

  const dateArg = (key: "date_from" | "date_to") => {
    const value = args[key];
    if (value === undefined || value === null || value === "") return undefined;
    if (typeof value !== "string" || !validDay(value)) invalid(`${key} must be YYYY-MM-DD`);
    return value;
  };
  const range = resolveProcurementRange({ from: dateArg("date_from"), to: dateArg("date_to") }, now);
  if (range.from > range.to) invalid("date_from must not be after date_to");
  // Same bound as get_procurement_invoice_lines, which returns nothing beyond 3660 days.
  if (Date.parse(range.to) - Date.parse(range.from) > 3660 * 86_400_000) invalid("the period may span at most 3660 days");

  const groupBy = args.group_by ?? null;
  if (groupBy !== null && !(PURCHASE_GROUP_BY as readonly unknown[]).includes(groupBy)) invalid(`group_by must be one of ${PURCHASE_GROUP_BY.join(", ")}`);

  return {
    v: 1,
    preset: preset as PurchaseTablePreset,
    columns,
    date_from: range.from,
    date_to: range.to,
    range_source: range.source,
    search_terms: searchTerms,
    supplier_code: supplierCode,
    group_by: groupBy === null || groupBy === "none" ? null : (groupBy as PurchaseGroupBy),
  };
}

/** Re-validates a stored spec (download path); never trusts the stored JSON blindly. */
export function parseStoredPurchaseSpec(value: Record<string, unknown>): PurchaseTableSpec {
  if (value.v !== 1) invalid("unsupported spec version");
  const spec = validatePurchaseTableArgs({
    preset: value.preset,
    columns: value.columns,
    date_from: value.date_from,
    date_to: value.date_to,
    search_terms: value.search_terms,
    supplier_code: value.supplier_code,
    group_by: value.group_by,
  });
  const source = value.range_source;
  return { ...spec, range_source: typeof source === "string" && ["default", "requested", "default_from", "default_to"].includes(source) ? source as PurchaseTableSpec["range_source"] : "requested" };
}


type DerivedLine = ProcurementInvoiceLine & {
  family: string;
  finish: string | null;
  size: string | null;
  width: string | null;
  thickness: number | null;
  grammage: number | null;
  year: string | null;
  quarter: string | null;
  matched_by: string | null;
};

export type PurchaseTableResult = {
  spec: PurchaseTableSpec;
  title: string;
  range: { from: string; to: string; label: string; note: string };
  lines: DerivedLine[];
  totalMatches: number;
  truncated: boolean;
  /** Lines the RPC matched that the preset dropped (paper: non-print families; lamination: not a lamination item). */
  excludedLines: number;
  annual: AnnualRow[] | null;
  /** The group_by sheet (item / supplier / item_size_supplier / quarter), null for none and family_year. */
  grouped: GroupRow[] | null;
  /** "סיכום לפי ספק": per supplier × item × unit × currency, weighted average and latest price. */
  bySupplier: GroupRow[];
};

export type AnnualRow = {
  family: string;
  finish: string | null;
  size: string | null;
  year: string | null;
  unit: string | null;
  currency: string | null;
  quantity: number | null;
  line_amount: number | null;
  lines: number;
  invoices: number;
  lines_without_quantity: number;
};

export type GroupRow = Record<string, AiTableCell> & {
  lines: number;
  invoices: number;
  quantity: number | null;
  line_amount: number | null;
  avg_price: number | null;
  latest_price: number | null;
  latest_at: string | null;
};

const MISSING_UNIT = "יחידה חסרה";
const UNKNOWN_CURRENCY = "לא ידוע";
const round = (value: number) => Math.round(value * 10000) / 10000;

export function groupFamilyYear(lines: DerivedLine[]): AnnualRow[] {
  const groups = new Map<string, AnnualRow & { invoiceKeys: Set<string> }>();
  for (const line of lines) {
    const key = JSON.stringify([line.family, line.finish, line.size, line.year, line.unit, line.currency]);
    let group = groups.get(key);
    if (!group) {
      group = { family: line.family, finish: line.finish, size: line.size, year: line.year, unit: line.unit, currency: line.currency, quantity: null, line_amount: null, lines: 0, invoices: 0, lines_without_quantity: 0, invoiceKeys: new Set() };
      groups.set(key, group);
    }
    group.lines += 1;
    // A quantity without a unit cannot be added to anything.
    if (line.unit && line.quantity !== null) group.quantity = round((group.quantity ?? 0) + line.quantity);
    else group.lines_without_quantity += 1;
    if (line.line_amount !== null) group.line_amount = round((group.line_amount ?? 0) + line.line_amount);
    if (line.invoice_no) group.invoiceKeys.add(`${line.supplier_code ?? ""}|${line.invoice_no}`);
  }
  const collator = new Intl.Collator("he");
  return [...groups.values()]
    .map(({ invoiceKeys, ...row }) => ({ ...row, invoices: invoiceKeys.size }))
    .sort((a, b) => collator.compare(a.family, b.family) || collator.compare(a.finish ?? "", b.finish ?? "") || collator.compare(a.size ?? "", b.size ?? "") || (b.year ?? "").localeCompare(a.year ?? "") || collator.compare(a.unit ?? "", b.unit ?? "") || collator.compare(a.currency ?? "", b.currency ?? ""));
}

const GROUP_KEYS: Record<Exclude<PurchaseGroupBy, "family_year">, Array<keyof DerivedLine>> = {
  item: ["item_code", "item_name"],
  supplier: ["supplier_name"],
  item_size_supplier: ["item_name", "width", "thickness", "grammage", "supplier_name"],
  quarter: ["quarter", "supplier_name", "item_name"],
};
const GROUP_LABELS: Record<string, string> = { item_code: "קוד פריט", item_name: "פריט", supplier_name: "ספק", width: "רוחב/מידה", thickness: "עובי (מיקרון)", grammage: "משקל (גרם)", quarter: "רבעון" };

/**
 * Groups lines by `keys` + unit + currency (never sums across units or currencies, R7). Weighted average price =
 * amount ÷ quantity over lines with a unit and a quantity; latest price = the newest line's unit price.
 */
export function groupLines(lines: DerivedLine[], keys: Array<keyof DerivedLine>): GroupRow[] {
  type Acc = { row: GroupRow; invoiceKeys: Set<string>; pricedAmount: number; pricedQuantity: number };
  const groups = new Map<string, Acc>();
  for (const line of lines) {
    const id = JSON.stringify([...keys.map((key) => line[key] ?? null), line.unit, line.currency]);
    const acc: Acc = groups.get(id) ?? {
      row: {
        ...Object.fromEntries(keys.map((key) => [key, (line[key] ?? null) as AiTableCell])),
        unit: line.unit ?? MISSING_UNIT, currency: line.currency ?? UNKNOWN_CURRENCY,
        lines: 0, invoices: 0, quantity: null, line_amount: null, avg_price: null, latest_price: null, latest_at: null,
      },
      invoiceKeys: new Set(), pricedAmount: 0, pricedQuantity: 0,
    };
    groups.set(id, acc);
    const { row } = acc;
    row.lines += 1;
    if (line.invoice_no) acc.invoiceKeys.add(`${line.supplier_code ?? ""}|${line.invoice_no}`);
    if (line.line_amount !== null) row.line_amount = round((row.line_amount ?? 0) + line.line_amount);
    if (line.unit && line.quantity !== null) {
      row.quantity = round((row.quantity ?? 0) + line.quantity);
      if (line.line_amount !== null && line.quantity > 0) {
        acc.pricedAmount += line.line_amount;
        acc.pricedQuantity += line.quantity;
      }
    }
    if (line.unit_price !== null && (!row.latest_at || (line.invoice_at ?? "") > row.latest_at)) {
      row.latest_at = line.invoice_at;
      row.latest_price = line.unit_price;
    }
  }
  return [...groups.values()]
    .map((acc) => ({ ...acc.row, invoices: acc.invoiceKeys.size, avg_price: acc.pricedQuantity > 0 ? round(acc.pricedAmount / acc.pricedQuantity) : null }))
    .sort((a, b) => (b.line_amount ?? 0) - (a.line_amount ?? 0));
}

const lower = (value: string | null | undefined) => (value ?? "").toLocaleLowerCase("he");
/** A line found only through its supplier's name ("התאמה לפי ספק", §4.7 item 6). */
export function supplierOnlyMatch(line: ProcurementInvoiceLine, terms: string[]) {
  const item = `${lower(line.item_name)} ${lower(line.item_code)}`;
  const supplier = lower(line.supplier_name);
  return terms.length > 0 && !terms.some((term) => item.includes(lower(term))) && terms.some((term) => supplier.includes(lower(term)));
}

export async function runPurchaseTable(spec: PurchaseTableSpec, signal?: AbortSignal): Promise<PurchaseTableResult> {
  const source = await fetchProcurementInvoiceLines({
    dateFrom: spec.date_from,
    dateTo: spec.date_to,
    searchTerms: spec.search_terms,
    supplierCode: spec.supplier_code,
    rowLimit: PURCHASE_TABLE_ROW_LIMIT,
  }, signal);
  const derived: DerivedLine[] = source.lines.map((line) => ({
    ...line,
    family: deriveFamily(line.item_name),
    finish: deriveFinish(line.item_name),
    size: deriveSize(line.item_name),
    width: deriveWidth(line.item_name),
    thickness: deriveThickness(line.item_name),
    grammage: deriveGrammage(line.item_name),
    year: line.invoice_at?.slice(0, 4) ?? null,
    quarter: line.invoice_at ? hebrewQuarterLabel(line.invoice_at) : null,
    matched_by: supplierOnlyMatch(line, spec.search_terms) ? "התאמה לפי ספק" : null,
  }));
  // §4.7: lamination is decided by the item's derived family, never by a supplier-name match (BRD-350 drops out).
  const lines = spec.preset === "paper"
    ? derived.filter((line) => !PAPER_EXCLUDED_FAMILIES.has(line.family))
    : spec.preset === "lamination" ? derived.filter((line) => line.family === "למינציה") : derived;
  // The note says which parts of the stored period were defaults when the table was first built.
  const { note } = resolveProcurementRange({
    from: spec.range_source === "default" || spec.range_source === "default_from" ? undefined : spec.date_from,
    to: spec.range_source === "default" || spec.range_source === "default_to" ? undefined : spec.date_to,
  });
  const groupBy = spec.group_by;
  return {
    spec,
    title: `${PRESETS[spec.preset].title}${spec.preset === "custom" ? `: ${spec.search_terms.length ? spec.search_terms.slice(0, 3).join(", ") : `ספק ${spec.supplier_code}`}` : ""}`,
    range: { from: spec.date_from, to: spec.date_to, label: hebrewDateRange(spec.date_from, spec.date_to), note },
    lines,
    totalMatches: Math.max(source.total_count - (derived.length - lines.length), lines.length),
    truncated: source.truncated,
    excludedLines: derived.length - lines.length,
    annual: groupBy === "family_year" ? groupFamilyYear(lines) : null,
    grouped: groupBy && groupBy !== "family_year" ? groupLines(lines, GROUP_KEYS[groupBy]) : null,
    bySupplier: groupLines(lines, ["supplier_name", "item_name"]),
  };
}

function lineValue(line: DerivedLine, key: PurchaseColumnKey): AiTableCell {
  if (key === "supplier") return line.supplier_name ?? line.supplier_code;
  if (key === "unit") return line.unit ?? MISSING_UNIT;
  if (key === "currency") return line.currency ?? UNKNOWN_CURRENCY;
  if (key === "quantity") return line.unit ? line.quantity : null;
  return (line[key] as AiTableCell | undefined) ?? null;
}

const ANNUAL_COLUMNS: AiTableColumn[] = [
  { key: "family", label: "משפחה", derived: true },
  { key: "finish", label: "גימור", derived: true },
  { key: "size", label: "גודל/עובי", derived: true },
  { key: "year", label: "שנה" },
  { key: "unit", label: "יחידה" },
  { key: "currency", label: "מטבע" },
  { key: "quantity", label: "כמות", type: "decimal" },
  { key: "line_amount", label: "סכום", type: "money" },
  { key: "lines", label: "שורות", type: "integer", sum: true },
  { key: "invoices", label: "חשבוניות", type: "integer" },
];

function annualRowValues(row: AnnualRow): Record<string, AiTableCell> {
  return {
    family: row.family,
    finish: row.finish ?? "לא צוין",
    size: row.size ?? "לא זוהה",
    year: row.year ?? "ללא תאריך",
    unit: row.unit ?? MISSING_UNIT,
    currency: row.currency ?? UNKNOWN_CURRENCY,
    quantity: row.quantity,
    line_amount: row.line_amount,
    lines: row.lines,
    invoices: row.invoices,
  };
}

function groupColumns(keys: Array<keyof DerivedLine>): AiTableColumn[] {
  return [
    ...keys.map((key) => ({ key: String(key), label: GROUP_LABELS[String(key)] ?? String(key), ...(key === "thickness" ? { type: "decimal" as const } : key === "grammage" ? { type: "integer" as const } : {}), ...(["width", "thickness", "grammage"].includes(String(key)) ? { derived: true } : {}) })),
    { key: "unit", label: "יחידה" },
    { key: "currency", label: "מטבע" },
    { key: "lines", label: "שורות", type: "integer", sum: true },
    { key: "invoices", label: "חשבוניות", type: "integer" },
    { key: "quantity", label: "כמות", type: "decimal" },
    { key: "line_amount", label: "סכום", type: "money" },
    { key: "avg_price", label: "מחיר ממוצע משוקלל", type: "unit_price" },
    { key: "latest_price", label: "מחיר אחרון", type: "unit_price" },
    { key: "latest_at", label: "תאריך מחיר אחרון", type: "date" },
  ];
}

export function purchaseLineColumns(spec: PurchaseTableSpec): AiTableColumn[] {
  return spec.columns.map((key) => {
    const config = PURCHASE_COLUMNS[key] as { label: string; type?: AiTableColumnType; derived?: boolean; sum?: boolean };
    return { key, label: config.label, ...(config.type ? { type: config.type } : {}), ...(config.derived ? { derived: true } : {}), ...(config.sum ? { sum: true } : {}) };
  });
}

const lineRows = (result: PurchaseTableResult) => result.lines.map((line) => Object.fromEntries(result.spec.columns.map((key) => [key, lineValue(line, key)])));
const currencyOf = (result: PurchaseTableResult) => singleCurrency(result.lines.map((line) => ({ currency: line.currency })));
const unitOf = (result: PurchaseTableResult) => singleCurrency(result.lines.map((line) => ({ unit: line.unit ?? MISSING_UNIT })), "unit");
const GROUP_SHEET_NAMES: Record<Exclude<PurchaseGroupBy, "family_year">, string> = { item: "סיכום לפי פריט", supplier: "סיכום לפי ספק ופריט", item_size_supplier: "לפי פריט, מידה וספק", quarter: "סיכום לפי רבעון" };

function caveats(result: PurchaseTableResult): string[] {
  const derivedShown = purchaseLineColumns(result.spec).some((column) => column.derived) || Boolean(result.annual || result.grouped);
  return [
    result.range.note && result.spec.range_source !== "requested" ? result.range.note : "",
    result.spec.preset === "paper" && result.excludedLines ? `הוצאו פריטי למינציה, פילם ונייר שאינו נייר הדפסה (${result.excludedLines} שורות).` : "",
    result.spec.preset === "lamination" && result.excludedLines ? `הוצאו ${result.excludedLines} שורות שאינן פריטי למינציה (נמצאו לפי שם הספק).` : "",
    "סכומים וכמויות אינם מאוחדים בין מטבעות או יחידות; כמות בשורה ללא יחידה אינה מוצגת.",
    derivedShown ? DERIVED_COLUMNS_NOTE : "",
    result.truncated ? `הרשימה נחתכה: נכללו ${result.lines.length} השורות הראשונות מתוך ${result.totalMatches}. צמצמו טווח או חיפוש לקבלת הכול.` : "",
  ].filter(Boolean);
}

/** Sheets in §3.7 order: פירוט שורות → the group_by sheet → סיכום לפי ספק. Row 1 is always the header. */
export function purchaseTableSheets(result: PurchaseTableResult): XlsxSheet[] {
  const currency = currencyOf(result);
  const unit = unitOf(result);
  const sheets: XlsxSheet[] = [{ name: "פירוט שורות", columns: toXlsxColumns(purchaseLineColumns(result.spec), { currency, unit }), rows: lineRows(result) }];
  if (result.annual)
    sheets.push({ name: "צריכה שנתית לפי משפחה", columns: toXlsxColumns(ANNUAL_COLUMNS, { currency, unit }), rows: result.annual.map(annualRowValues) });
  if (result.grouped && result.spec.group_by && result.spec.group_by !== "family_year")
    sheets.push({ name: GROUP_SHEET_NAMES[result.spec.group_by], columns: toXlsxColumns(groupColumns(GROUP_KEYS[result.spec.group_by]), { currency, unit: "mixed" }), rows: result.grouped });
  if (result.spec.group_by !== "supplier")
    sheets.push({ name: "סיכום לפי ספק", columns: toXlsxColumns(groupColumns(["supplier_name", "item_name"]), { currency, unit: "mixed" }), rows: result.bySupplier });
  return sheets;
}

/** The workbook with its "פרטים" sheet (§3.7). */
export function purchaseTableWorkbook(result: PurchaseTableResult, meta: { generatedBy?: string | null; now?: Date } = {}): XlsxWorkbookSpec {
  const filters: Array<[string, string]> = [];
  if (result.spec.search_terms.length) filters.push(["חיפוש", result.spec.search_terms.join(", ")]);
  if (result.spec.supplier_code) filters.push(["ספק", result.spec.supplier_code]);
  if (result.spec.group_by) filters.push(["קיבוץ", { item: "פריט", supplier: "ספק", item_size_supplier: "פריט, מידה וספק", quarter: "רבעון", family_year: "משפחה ושנה" }[result.spec.group_by]]);
  const details: XlsxDetails = {
    title: result.title,
    range: result.range.label,
    filters,
    generatedAt: meta.now ?? new Date(),
    generatedBy: meta.generatedBy ?? null,
    source: "שורות חשבוניות ספק מ-BINA",
    rowCount: result.lines.length,
    caveats: caveats(result),
  };
  return { sheets: purchaseTableSheets(result), details };
}

const FOLLOWUPS: Record<PurchaseTablePreset, string[]> = {
  lamination: ["רכש למינציה לפי ספק", "אותה טבלה מול 2025", "רק למינציה מט"],
  paper: ["צריכת נייר לפי משפחה ושנה", "מחיר לטון: יבוא מול מקומי", "רכש נייר לפי ספק"],
  custom: ["אותה טבלה לפי ספק", "אותה טבלה לפי רבעון", "אותה טבלה מול 2025"],
};

/** The chat artifact: preview of the grouped table when grouped, otherwise of the lines. Totals over ALL lines. */
export function purchaseTableArtifact(result: PurchaseTableResult, saved: { id: string }, downloadBase = "/api/admin/ai/tables"): AiTableArtifact {
  const currency = currencyOf(result);
  const unit = unitOf(result);
  const groupBy = result.spec.group_by;
  const columns = result.annual ? ANNUAL_COLUMNS : result.grouped && groupBy && groupBy !== "family_year" ? groupColumns(GROUP_KEYS[groupBy]) : purchaseLineColumns(result.spec);
  const rows = result.annual ? result.annual.map(annualRowValues) : result.grouped ?? lineRows(result);
  const lineTotals = computeTotals(lineRows(result), [...purchaseLineColumns(result.spec), ...(result.spec.columns.includes("quantity") ? [{ key: "quantity", label: "כמות", type: "decimal" as const, sum: true }] : [])], { currency, unit });
  const totals = result.annual || result.grouped
    ? (currency !== "mixed" && rows.length ? { line_amount: rows.reduce((sum, row) => sum + (typeof row.line_amount === "number" ? row.line_amount : 0), 0), lines: result.lines.length } : { lines: result.lines.length })
    : lineTotals;
  const money = currency && currency !== "mixed" ? currency : null;
  return {
    id: saved.id,
    kind: result.annual || result.grouped ? "purchase_summary" : "purchase_lines",
    title: `${result.title} · ${result.range.label}${result.annual ? " · צריכה שנתית" : result.grouped && groupBy && groupBy !== "family_year" ? ` · ${GROUP_SHEET_NAMES[groupBy]}` : ""}`,
    columns: columns.map((column) => (column.type === "money" || column.type === "unit_price") && money ? { ...column, currency: money } : column),
    previewRows: rows.slice(0, AI_TABLE_PREVIEW_ROWS),
    totalRows: result.annual || result.grouped ? rows.length : result.totalMatches,
    truncated: result.truncated,
    totals,
    ...(money && money !== "ILS" ? { currency: money } : {}),
    followups: FOLLOWUPS[result.spec.preset],
    note: [
      result.annual || result.grouped ? `הקובץ כולל גם גיליון פירוט שורות (${result.lines.length} שורות) וסיכום לפי ספק.` : "הקובץ כולל גם סיכום לפי ספק עם מחיר ממוצע ומחיר אחרון.",
      columns.some((column) => column.derived) ? "עמודות עם * נגזרו מתיאור הפריט." : "",
      result.spec.preset === "lamination" && result.excludedLines ? `הוצאו ${result.excludedLines} שורות שאינן למינציה.` : "",
      currency === "mixed" ? "סכומים במטבעות שונים אינם מסוכמים." : "",
      result.truncated ? `נכללו ${result.lines.length} השורות הראשונות מתוך ${result.totalMatches}.` : "",
    ].filter(Boolean).join(" ") || undefined,
    downloadUrl: `${downloadBase}/${saved.id}?format=xlsx`,
    generatedAt: new Date().toISOString(),
  };
}

/** What the model sees: counts and per-unit / per-currency totals only, never rows. */
export function purchaseTableSummary(result: PurchaseTableResult) {
  const byUnit = new Map<string, { unit: string; quantity: number | null; lines: number; linesWithoutQuantity: number }>();
  const byCurrency = new Map<string, { currency: string; amount: number | null; lines: number }>();
  for (const line of result.lines) {
    const unit = line.unit ?? MISSING_UNIT;
    const u = byUnit.get(unit) ?? { unit, quantity: null, lines: 0, linesWithoutQuantity: 0 };
    u.lines += 1;
    if (line.unit && line.quantity !== null) u.quantity = round((u.quantity ?? 0) + line.quantity);
    else u.linesWithoutQuantity += 1;
    byUnit.set(unit, u);
    const currency = line.currency ?? UNKNOWN_CURRENCY;
    const c = byCurrency.get(currency) ?? { currency, amount: null, lines: 0 };
    c.lines += 1;
    if (line.line_amount !== null) c.amount = round((c.amount ?? 0) + line.line_amount);
    byCurrency.set(currency, c);
  }
  return {
    grain: "חשבונית ספק",
    preset: result.spec.preset,
    range: result.range,
    searchTerms: result.spec.search_terms,
    supplierCode: result.spec.supplier_code,
    groupBy: result.spec.group_by,
    columns: purchaseLineColumns(result.spec).map((column) => column.label),
    rowCount: result.lines.length,
    totalMatches: result.totalMatches,
    truncated: result.truncated,
    excludedNonPaperLines: result.spec.preset === "paper" ? result.excludedLines : undefined,
    excludedNonLaminationLines: result.spec.preset === "lamination" ? result.excludedLines : undefined,
    supplierOnlyMatches: result.lines.filter((line) => line.matched_by).length || undefined,
    quantityByUnit: [...byUnit.values()],
    amountByCurrency: [...byCurrency.values()],
    suppliers: result.bySupplier.length,
    annualGroups: result.annual ? result.annual.length : undefined,
    derivedColumns: "משפחה, גימור, רוחב, עובי ומשקל נגזרו מתיאור הפריט ואינם שדה ב-BINA.",
  };
}
