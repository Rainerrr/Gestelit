import { hebrewDateRange } from "@/lib/format/hebrew";
import { resolveProcurementRange } from "@/lib/procurement/range";
import type { XlsxColumn, XlsxSheet } from "@/lib/export/xlsx";
import type { AiTableArtifact, AiTableCell, AiTableColumn } from "@/lib/ai/tables/types";
import { AI_TABLE_PREVIEW_ROWS } from "@/lib/ai/tables/types";
import {
  fetchProcurementInvoiceLines,
  type ProcurementInvoiceLine,
} from "@/lib/ai/tables/procurement-lines";
import { DERIVED_COLUMNS_NOTE, deriveFamily, deriveFinish, deriveSize } from "@/lib/ai/tables/item-derivations";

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
  invoice_no: { label: "מס׳ חשבונית", width: 14 },
  item_code: { label: "קוד פריט", width: 14 },
  item_name: { label: "תיאור", width: 42 },
  family: { label: "משפחה", derived: true, width: 16 },
  finish: { label: "גימור", derived: true, width: 12 },
  size: { label: "גודל/עובי", derived: true, width: 18 },
  quantity: { label: "כמות", type: "number" },
  unit: { label: "יחידה", width: 10 },
  unit_price: { label: "מחיר", type: "number" },
  line_amount: { label: "סכום", type: "number" },
  currency: { label: "מטבע", width: 8 },
} as const satisfies Record<string, { label: string; type?: "number" | "date"; derived?: boolean; width?: number }>;
export type PurchaseColumnKey = keyof typeof PURCHASE_COLUMNS;
const COLUMN_KEYS = Object.keys(PURCHASE_COLUMNS) as PurchaseColumnKey[];
export const PURCHASE_COLUMN_LABELS = COLUMN_KEYS.map((key) => PURCHASE_COLUMNS[key].label);

const ALL_COLUMNS: PurchaseColumnKey[] = [...COLUMN_KEYS];
const PRESETS: Record<PurchaseTablePreset, { title: string; searchTerms: string[]; columns: PurchaseColumnKey[] }> = {
  lamination: {
    title: "רכש למינציה",
    searchTerms: ["למינציה", "laminat"],
    columns: ["supplier", "invoice_at", "invoice_no", "item_code", "item_name", "finish", "size", "quantity", "unit", "unit_price", "line_amount", "currency"],
  },
  paper: {
    title: "רכש נייר",
    searchTerms: ["נייר", "כרומו", "מונקן", "אופסט", "בריסטול", "דופלקס", "קרטון", "paper"],
    columns: ALL_COLUMNS,
  },
  custom: { title: "רכש לפי חיפוש", searchTerms: [], columns: ALL_COLUMNS },
};
// The paper preset excludes what the paper screen excludes (R6): lamination, film and non-print paper.
const PAPER_EXCLUDED_FAMILIES = new Set(["למינציה", "פילם", "לא נייר הדפסה"]);

export type PurchaseTableSpec = {
  v: 1;
  preset: PurchaseTablePreset;
  columns: PurchaseColumnKey[];
  date_from: string;
  date_to: string;
  range_source: ReturnType<typeof resolveProcurementRange>["source"];
  search_terms: string[];
  supplier_code: string | null;
  group_by: "family_year" | null;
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
  const key = COLUMN_KEYS.find((candidate) => normalizeLabel(PURCHASE_COLUMNS[candidate].label) === label);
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
  if (groupBy !== null && groupBy !== "family_year" && groupBy !== "none") invalid("group_by must be family_year or omitted");

  return {
    v: 1,
    preset: preset as PurchaseTablePreset,
    columns,
    date_from: range.from,
    date_to: range.to,
    range_source: range.source,
    search_terms: searchTerms,
    supplier_code: supplierCode,
    group_by: groupBy === "family_year" ? "family_year" : null,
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

type DerivedLine = ProcurementInvoiceLine & { family: string; finish: string | null; size: string | null; year: string | null };

export type PurchaseTableResult = {
  spec: PurchaseTableSpec;
  title: string;
  range: { from: string; to: string; label: string; note: string };
  lines: DerivedLine[];
  totalMatches: number;
  truncated: boolean;
  excludedLines: number;
  annual: AnnualRow[] | null;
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
    year: line.invoice_at?.slice(0, 4) ?? null,
  }));
  const lines = spec.preset === "paper" ? derived.filter((line) => !PAPER_EXCLUDED_FAMILIES.has(line.family)) : derived;
  // The note says which parts of the stored period were defaults when the table was first built.
  const { note } = resolveProcurementRange({
    from: spec.range_source === "default" || spec.range_source === "default_from" ? undefined : spec.date_from,
    to: spec.range_source === "default" || spec.range_source === "default_to" ? undefined : spec.date_to,
  });
  return {
    spec,
    title: `${PRESETS[spec.preset].title}${spec.preset === "custom" ? `: ${spec.search_terms.length ? spec.search_terms.slice(0, 3).join(", ") : `ספק ${spec.supplier_code}`}` : ""}`,
    range: { from: spec.date_from, to: spec.date_to, label: hebrewDateRange(spec.date_from, spec.date_to), note },
    lines,
    totalMatches: Math.max(source.total_count - (derived.length - lines.length), lines.length),
    truncated: source.truncated,
    excludedLines: derived.length - lines.length,
    annual: spec.group_by === "family_year" ? groupFamilyYear(lines) : null,
  };
}

function lineValue(line: DerivedLine, key: PurchaseColumnKey): AiTableCell {
  if (key === "supplier") return line.supplier_name ?? line.supplier_code;
  if (key === "unit") return line.unit ?? MISSING_UNIT;
  if (key === "currency") return line.currency ?? UNKNOWN_CURRENCY;
  if (key === "quantity") return line.unit ? line.quantity : null;
  return line[key] ?? null;
}

const ANNUAL_COLUMNS: AiTableColumn[] = [
  { key: "family", label: "משפחה", derived: true },
  { key: "finish", label: "גימור", derived: true },
  { key: "size", label: "גודל/עובי", derived: true },
  { key: "year", label: "שנה" },
  { key: "unit", label: "יחידה" },
  { key: "currency", label: "מטבע" },
  { key: "quantity", label: "כמות", type: "number" },
  { key: "line_amount", label: "סכום", type: "number" },
  { key: "lines", label: "שורות", type: "number" },
  { key: "invoices", label: "חשבוניות", type: "number" },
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

export function purchaseLineColumns(spec: PurchaseTableSpec): AiTableColumn[] {
  return spec.columns.map((key) => {
    const config = PURCHASE_COLUMNS[key] as { label: string; type?: "number" | "date"; derived?: boolean };
    return { key, label: config.label, ...(config.type ? { type: config.type } : {}), ...(config.derived ? { derived: true } : {}) };
  });
}

function sourceNote(result: PurchaseTableResult) {
  const parts = [
    `טווח: ${result.range.label}${result.range.note && result.spec.range_source !== "requested" ? ` (${result.range.note})` : ""}.`,
    `מקור: שורות חשבוניות ספק מ-BINA.${result.spec.search_terms.length ? ` חיפוש: ${result.spec.search_terms.join(", ")}.` : ""}${result.spec.supplier_code ? ` ספק ${result.spec.supplier_code}.` : ""}`,
    result.spec.preset === "paper" ? `הוצאו פריטי למינציה, פילם ונייר שאינו נייר הדפסה (${result.excludedLines} שורות).` : "",
    "סכומים וכמויות אינם מאוחדים בין מטבעות או יחידות; כמות בשורה ללא יחידה אינה מוצגת.",
    result.truncated ? `הרשימה נחתכה: מוצגות ${result.lines.length} השורות הראשונות מתוך ${result.totalMatches}. צמצמו טווח או חיפוש לקבלת הכול.` : "",
  ];
  return parts.filter(Boolean).join(" ");
}

const xlsxColumn = (column: AiTableColumn): XlsxColumn => {
  const width = (PURCHASE_COLUMNS as Record<string, { width?: number }>)[column.key]?.width;
  return { key: column.key, label: column.derived ? `${column.label} *` : column.label, ...(column.type ? { type: column.type } : {}), ...(width ? { width } : {}) };
};

/** Sheet 1 "פירוט שורות"; sheet 2 "צריכה שנתית לפי משפחה" when grouped. */
export function purchaseTableSheets(result: PurchaseTableResult): XlsxSheet[] {
  const lineColumns = purchaseLineColumns(result.spec);
  const derivedShown = lineColumns.some((column) => column.derived);
  const sheets: XlsxSheet[] = [{
    name: "פירוט שורות",
    note: [sourceNote(result), derivedShown ? DERIVED_COLUMNS_NOTE : ""].filter(Boolean).join(" "),
    columns: lineColumns.map(xlsxColumn),
    rows: result.lines.map((line) => Object.fromEntries(result.spec.columns.map((key) => [key, lineValue(line, key)]))),
  }];
  if (result.annual)
    sheets.push({
      name: "צריכה שנתית לפי משפחה",
      note: `צריכה שנתית לפי משפחה × גימור × גודל/עובי × שנה, בנפרד לכל יחידה ומטבע. ${DERIVED_COLUMNS_NOTE} ${result.truncated ? "הסיכום מבוסס על השורות שנכללו בלבד, כי הרשימה נחתכה." : ""}`.trim(),
      columns: ANNUAL_COLUMNS.map(xlsxColumn),
      rows: result.annual.map(annualRowValues),
    });
  return sheets;
}

/** The chat artifact: preview of the annual table when grouped, otherwise of the lines. */
export function purchaseTableArtifact(result: PurchaseTableResult, saved: { id: string; expiresAt?: string }, downloadBase = "/api/admin/ai/tables"): AiTableArtifact {
  const grouped = Boolean(result.annual);
  const columns = grouped ? ANNUAL_COLUMNS : purchaseLineColumns(result.spec);
  const rows = grouped
    ? result.annual!.map(annualRowValues)
    : result.lines.map((line) => Object.fromEntries(result.spec.columns.map((key) => [key, lineValue(line, key)])));
  return {
    id: saved.id,
    title: `${result.title} · ${result.range.label}${grouped ? " · צריכה שנתית" : ""}`,
    columns,
    previewRows: rows.slice(0, AI_TABLE_PREVIEW_ROWS),
    totalRows: grouped ? rows.length : result.totalMatches,
    truncated: result.truncated,
    note: [
      grouped ? `הקובץ כולל גם גיליון פירוט שורות (${result.lines.length} שורות).` : "",
      columns.some((column) => column.derived) ? "עמודות עם * נגזרו מתיאור הפריט." : "",
      result.truncated ? `נכללו ${result.lines.length} השורות הראשונות מתוך ${result.totalMatches}.` : "",
    ].filter(Boolean).join(" ") || undefined,
    downloadUrl: `${downloadBase}/${saved.id}?format=xlsx`,
    ...(saved.expiresAt ? { expiresAt: saved.expiresAt } : {}),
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
    columns: purchaseLineColumns(result.spec).map((column) => column.label),
    rowCount: result.lines.length,
    totalMatches: result.totalMatches,
    truncated: result.truncated,
    excludedNonPaperLines: result.spec.preset === "paper" ? result.excludedLines : undefined,
    quantityByUnit: [...byUnit.values()],
    amountByCurrency: [...byCurrency.values()],
    annualGroups: result.annual ? result.annual.length : undefined,
    derivedColumns: "משפחה, גימור וגודל/עובי נגזרו מתיאור הפריט ואינם שדה ב-BINA.",
  };
}
