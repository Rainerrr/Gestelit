import type { AiTableArtifact, AiTableCell, AiTableColumn } from "@/lib/ai/tables/types";

/**
 * Which columns and which row order an AI answer table previews on a narrow surface (the 400px dock, the phone
 * sheet). The file always holds every column and row; the preview has to keep the column the question is about.
 *
 * A table can declare its own preview (`table.preview`, set by the tool that built it). Otherwise the kind's profile
 * below applies, then the generic rules: a column the question names comes first, money before counts, days late
 * and percentages before codes, and a column that tells apart rows whose identity repeats (date, year, currency) is
 * always kept. The greedy fill never skips a more important column to squeeze in a narrow, less important one.
 */

export type PreviewSortKey = { key: string; dir: "asc" | "desc"; /** Rows with a value come first (flags). */ presentFirst?: boolean };
export type TablePreview = {
  /** The sticky first column (key or label). Default: the first text column. */
  identity?: string;
  /** Keys (or labels) in the order they matter most for this table. */
  columns?: string[];
  /** Columns that only repeat another one in the preview (e.g. "סכום" next to "יתרה פתוחה"). */
  drop?: string[];
  /** Row order for the preview, applied only when every row is loaded. */
  sort?: PreviewSortKey[];
  /**
   * Columns that matter only when their value differs between rows (the supplier on lamination lines): when the
   * preview rows hold 2+ different values the column moves up to right after the first declared figure; when every
   * row has the same value it adds nothing the headline does not already say and keeps its declared place.
   */
  varied?: string[];
  /**
   * Columns that always show next to the identity, whatever the width (the row's identity parts and the asked
   * measure: date · supplier · item · amount on purchase lines). Text cells truncate to make room.
   */
  keep?: string[];
};

export type PreviewTable = AiTableArtifact & { preview?: TablePreview | null };

/** Defaults per registry kind (admin spec §4.6), until each tool declares `preview` itself. */
const KIND_PREVIEW: Record<string, TablePreview> = {
  labour_job_cost: { columns: ["pct_of_rated", "station_name", "production_hours", "flag"], sort: [{ key: "pct_of_rated", dir: "asc" }] },
  labour_day: {
    identity: "worker_name",
    columns: ["work_date", "net_hours", "flag", "gross_hours", "deviation_hours"],
    sort: [{ key: "flag", dir: "asc", presentFirst: true }, { key: "work_date", dir: "asc" }],
  },
  open_debts: {
    columns: ["overdue_days", "open_amount", "due_at", "document_no", "aging_bucket", "invoice_count"],
    drop: ["total_amount"],
    sort: [{ key: "overdue_days", dir: "desc" }, { key: "open_amount", dir: "desc" }],
  },
  supplier_summary: { columns: ["line_amount", "invoice_count"], sort: [{ key: "line_amount", dir: "desc" }] },
  // Lamination / paper lines: date · item · amount · invoice no. When the lines come from 2+ suppliers ("which
  // supplier?"), the supplier takes the place right after the amount.
  // Lamination / paper lines (§4.5 mock: date | supplier | item | qty | unit price | sum): the row is told apart by
  // date, supplier and item, and the asked figure is the amount; these always show, quantity and price when room.
  // Quantity is part of the line's answer (how much at what amount); text cells narrow to make room (fitColumns).
  purchase_lines: { identity: "invoice_at", columns: ["supplier", "item_name", "quantity", "line_amount", "unit_price", "invoice_no"], keep: ["supplier", "item_name", "quantity", "line_amount"] },
  // Grouped purchases ("לפי פריט, מידה וספק"): the group's parts that differ between rows, the amount, the quantity and
  // the weighted price; a part with no value on any row (no size in the item text) adds nothing.
  purchase_summary: {
    columns: ["line_amount", "amount", "quantity", "avg_price", "item_name", "year", "finish", "size", "width", "thickness", "grammage", "supplier_name"],
    varied: ["supplier_name", "width", "thickness", "grammage", "size", "year"],
    keep: ["line_amount", "quantity"],
  },
  jobs: { identity: "job_number", columns: ["days_late", "due_date", "current_station", "customer_name", "route_position"], sort: [{ key: "days_late", dir: "desc" }, { key: "due_date", dir: "asc" }] },
  work_orders_risk: { identity: "work_order_id", columns: ["days_late", "overdue_days", "due_date", "due_at", "customer_name"] },
  // Landed cost comparison: the per-ton figure (estimate and final) is the question; the file holds the rest.
  landed_costs: { identity: "reference", columns: ["estimated.per_ton_ils", "final.per_ton_ils", "total_tons", "estimated.total_ils", "final.total_ils"], keep: ["estimated.per_ton_ils", "final.per_ton_ils"] },
  weekly_compare: { identity: "metric", columns: ["w0", "w1", "diff"], keep: ["w0", "w1", "diff"] },
  weekly_incoming: { identity: "work_order_id", columns: ["prepare", "material_state", "due_at", "customer_name"], keep: ["prepare", "material_state"] },
  sales_inactive: { identity: "customer_name", columns: ["last_activity_at", "days_since_activity", "salesperson"], keep: ["last_activity_at"] },
  material_readiness: { identity: "work_order_id", columns: ["material_state", "short_or_unknown_item_count", "purchase_requested_item_count"], keep: ["material_state"] },
  release_candidates: { identity: "work_order_id", columns: ["due_at", "customer_name", "release_state", "title"], keep: ["release_state"], sort: [{ key: "due_at", dir: "asc" }] },
  floor_reports: { columns: ["downtime_minutes", "scrap", "scrap_pct", "good"] },
  job_time: { identity: "job_number", columns: ["net_share", "gross_hours", "net_hours", "station_list"] },
  sales_activity: { columns: ["activities", "invoiced_amount", "quote_sent", "won", "overdue"], sort: [{ key: "activities", dir: "desc" }] },
  sales_invoices: { columns: ["total_amount", "invoice_at", "customer_name"] },
};

const NUMERIC = new Set(["number", "integer", "decimal", "money", "unit_price", "percent", "hours"]);
export const isNumericColumn = (column: Pick<AiTableColumn, "type">) => NUMERIC.has(column.type ?? "text");
export const isDateColumn = (column: Pick<AiTableColumn, "type">) => column.type === "date" || column.type === "datetime";
/** A column that holds ISO currency codes (open_debts.currency, purchase lines "מטבע"). */
export const isCurrencyColumn = (column: Pick<AiTableColumn, "key" | "label">) =>
  column.key === "currency" || column.key.endsWith("_currency") || column.label === "מטבע";

const LATE_RE = /late|overdue|days|איחור|ימים|ימי/i;
const STATION_RE = /station|תחנה/i;
const AMOUNT_RE = /amount|סכום|יתרה|הוצאה|₪/i;

export function previewFor(table: PreviewTable): TablePreview {
  return table.preview ?? (table.kind ? KIND_PREVIEW[table.kind] : undefined) ?? {};
}

const findColumn = (columns: AiTableColumn[], ref: string) => {
  const index = columns.findIndex((column) => column.key === ref);
  return index >= 0 ? index : columns.findIndex((column) => column.label === ref);
};

/** The column that names the row: the declared identity, else the first that is not a date, a figure or a currency. */
export function identityColumnIndex(columns: AiTableColumn[], preview: TablePreview = {}): number {
  if (preview.identity) {
    const declared = findColumn(columns, preview.identity);
    if (declared >= 0) return declared;
  }
  const named = (column: AiTableColumn) => !isDateColumn(column) && !isNumericColumn(column) && !isCurrencyColumn(column);
  // A name reads better than a code ("למינציה מט 32 מיקרון", not "LAM-M32"); a code only when there is no name.
  const text = columns.findIndex((column) => named(column) && column.type !== "id");
  if (text >= 0) return text;
  const index = columns.findIndex(named);
  return index >= 0 ? index : 0;
}

const normalizeText = (text: string) => text.replace(/\([^)]*\)/g, " ").replace(/[^\p{L}\p{N}%]+/gu, " ").replace(/\s+/g, " ").trim();

/** Does the question name this column? Its whole label, without units ("מהתקן", "ימי איחור", "סכום"). */
export function questionNames(column: AiTableColumn, question?: string | null) {
  if (!question) return false;
  const asked = normalizeText(question);
  // "הערכה · עלות לטון (₪)" is named by "עלות לטון": the label's own last part counts too.
  // "רוחב/מידה" is named by "מידה" ("לפי פריט, מידה וספק"): each part of a slashed label counts on its own.
  const parts = [column.label, column.label.split(" · ").at(-1) ?? "", ...column.label.split("/")].map(normalizeText);
  return parts.some((label) => label.length >= 3 && asked.includes(label));
}

/** How much a column matters in a narrow preview (higher = kept first). 0 = only when it tells rows apart. */
export function columnPriority(column: AiTableColumn, hasTotal: boolean, question?: string | null): number {
  if (isCurrencyColumn(column)) return 0;
  const type = column.type ?? "text";
  const text = `${column.key} ${column.label}`;
  let score: number;
  if (type === "money" || (isNumericColumn(column) && AMOUNT_RE.test(text))) score = 8;
  else if (LATE_RE.test(text) && !isDateColumn(column)) score = 7;
  else if (type === "percent") score = 6;
  else if (type === "hours" || (hasTotal && type !== "integer")) score = 5;
  else if (type === "unit_price") score = 4;
  else if (STATION_RE.test(text)) score = 4;
  else if (isNumericColumn(column)) score = hasTotal || column.sum ? 3.5 : 3;
  else if (isDateColumn(column)) score = 2;
  else if (type === "id") score = 1;
  else score = 2;
  return questionNames(column, question) ? score + 10 : score;
}

const cellKey = (value: AiTableCell | undefined) => (value === null || value === undefined ? "" : String(value));

/**
 * The column that best tells apart preview rows that read the same in the kept columns (the same worker on two days,
 * one supplier in two currencies, a paper family in two years). -1 when the rows are already distinct.
 */
function disambiguator(columns: AiTableColumn[], rows: Array<Record<string, AiTableCell>>, kept: number[], candidates: number[]): number {
  const signature = (row: Record<string, AiTableCell>, extra: number | null) =>
    [...kept, ...(extra === null ? [] : [extra])].filter((index) => !isNumericColumn(columns[index]) || columns[index].type === "id").map((index) => cellKey(row[columns[index].key])).join("\u0001");
  const distinct = (extra: number | null) => new Set(rows.map((row) => signature(row, extra))).size;
  const base = distinct(null);
  if (base >= rows.length) return -1;
  let best = -1;
  let bestCount = base;
  for (const index of candidates) {
    const column = columns[index];
    if (isNumericColumn(column) && column.type !== "id" && column.key !== "year") continue;
    const count = distinct(index);
    if (count > bestCount) {
      best = index;
      bestCount = count;
    }
  }
  return best;
}

/** True when column b repeats column a on every preview row (a "סכום" equal to "יתרה פתוחה"). */
const repeats = (rows: Array<Record<string, AiTableCell>>, a: AiTableColumn, b: AiTableColumn) =>
  rows.length > 0 && rows.every((row) => cellKey(row[a.key]) === cellKey(row[b.key]));

const CURRENCY_SUFFIX = /\s*\((?:₪|\$|€|£|ש״ח|ILS|USD|EUR|GBP)\)\s*$/;

/** Money columns that are one measure split by currency ("סכום (₪)", "סכום ($)"): all of them, or none. */
export function currencySplitColumns(columns: AiTableColumn[]): number[] {
  const groups = new Map<string, number[]>();
  columns.forEach((column, index) => {
    if (column.type !== "money" || !CURRENCY_SUFFIX.test(column.label)) return;
    const base = column.label.replace(CURRENCY_SUFFIX, "");
    groups.set(base, [...(groups.get(base) ?? []), index]);
  });
  return [...groups.values()].filter((indexes) => indexes.length >= 2).flat();
}

export type FitInput = {
  table: PreviewTable;
  width: number;
  /** Estimated px width per column index. */
  widths: number[];
  question?: string | null;
  sample: Array<Record<string, AiTableCell>>;
};

/**
 * The columns to show in `width` px, in display order (identity first, the rest in table order). null = all fit.
 */
export function chooseColumns({ table, width, widths, question, sample }: FitInput): AiTableColumn[] | null {
  const columns = table.columns;
  if (widths.reduce((sum, px) => sum + px, 0) <= width) return null;
  const preview = previewFor(table);
  const totals = table.totals ?? null;
  const identity = identityColumnIndex(columns, preview);
  const declared = (preview.columns ?? []).map((ref) => findColumn(columns, ref)).filter((index) => index >= 0 && index !== identity);
  // A varied column (2+ distinct values in the preview rows) moves to right after the first declared figure.
  for (const ref of preview.varied ?? []) {
    const index = findColumn(columns, ref);
    if (index < 0 || index === identity) continue;
    if (new Set(sample.map((row) => cellKey(row[columns[index].key])).filter(Boolean)).size < 2) continue;
    const at = declared.indexOf(index);
    if (at >= 0) declared.splice(at, 1);
    const firstFigure = declared.findIndex((candidate) => isNumericColumn(columns[candidate]) && columns[candidate].type !== "id");
    declared.splice(firstFigure >= 0 ? firstFigure + 1 : Math.min(1, declared.length), 0, index);
  }
  const dropped = new Set((preview.drop ?? []).map((ref) => findColumn(columns, ref)).filter((index) => index >= 0));
  const hasTotal = (column: AiTableColumn) => Boolean(totals && totals[column.key] !== null && totals[column.key] !== undefined);
  const ranked = columns
    .map((column, index) => {
      const named = questionNames(column, question);
      const declaredAt = declared.indexOf(index);
      // A declared column outranks the generic score; a column the question names outranks both.
      const priority = (named ? 100 : 0) + (declaredAt >= 0 ? 50 - declaredAt : columnPriority(column, hasTotal(column)));
      return { index, priority };
    })
    .filter((candidate) => candidate.index !== identity && candidate.priority > 0 && !(dropped.has(candidate.index) && !questionNames(columns[candidate.index], question)))
    .sort((a, b) => b.priority - a.priority || a.index - b.index);

  const keep: number[] = [identity];
  let used = widths[identity];
  const hasValue = (index: number) => sample.length === 0 || sample.some((row) => cellKey(row[columns[index].key]) !== "");
  // Always shown: the declared identity parts and measure, every column the question names, and the measure split by
  // currency ("סכום (₪)" and "סכום ($)": a supplier paid in dollars is invisible without its column). A column with no
  // value on any preview row is never forced in (a size the item texts do not carry).
  const mandatory = [
    ...(preview.keep ?? []).map((ref) => findColumn(columns, ref)),
    ...columns.map((column, index) => (questionNames(column, question) ? index : -1)),
    ...currencySplitColumns(columns),
  ].filter((index, at, list) => index >= 0 && index !== identity && list.indexOf(index) === at && hasValue(index));
  for (const index of mandatory) {
    keep.push(index);
    used += widths[index];
  }
  for (const candidate of ranked) {
    if (keep.includes(candidate.index)) continue;
    const column = columns[candidate.index];
    // An empty column (no value on any preview row) never takes room, even when the question names it.
    if (!hasValue(candidate.index)) continue;
    // A figure that only repeats a kept one on every row ("סכום" = "יתרה פתוחה") adds nothing.
    if (keep.some((index) => isNumericColumn(columns[index]) && repeats(sample, columns[index], column))) continue;
    // A text column with the same value on every row ("נייר אופסט 80 גרם" on all the lines of that item) only
    // repeats the title; its room goes to a column that differs (the supplier).
    if (sample.length > 1 && !isNumericColumn(column) && !questionNames(column, question) && new Set(sample.map((row) => cellKey(row[column.key]))).size === 1) continue;
    if (used + widths[candidate.index] > width) {
      // The most important figure always shows, even when it alone overflows; after that the fill stops, so a
      // narrow low-value column (גימור, שורות) never takes the place of the one that did not fit.
      if (keep.length === 1) {
        keep.push(candidate.index);
        used += widths[candidate.index];
      }
      break;
    }
    keep.push(candidate.index);
    used += widths[candidate.index];
  }

  // Rows that read the same (same worker, two days) get the column that tells them apart, in place of the last kept.
  const rest = columns.map((_, index) => index).filter((index) => !keep.includes(index));
  const extra = disambiguator(columns, sample, keep, rest);
  if (extra >= 0) {
    // Make room by dropping the least important figure (never a column that is part of the row's name, nor the
    // first figure).
    while (used + widths[extra] > width) {
      let at = -1;
      for (let i = keep.length - 1; i >= 2; i -= 1) {
        const column = columns[keep[i]];
        if (isNumericColumn(column) && column.type !== "id" && !mandatory.includes(keep[i])) {
          at = i;
          break;
        }
      }
      if (at < 0) break;
      used -= widths[keep[at]];
      keep.splice(at, 1);
    }
    keep.push(extra);
  }

  const ordered = keep.slice(1).sort((a, b) => {
    const da = declared.indexOf(a);
    const db = declared.indexOf(b);
    // Declared order when the table declares one; table order otherwise.
    if (da >= 0 && db >= 0) return da - db;
    return a - b;
  });
  return [columns[identity], ...ordered.map((index) => columns[index])];
}

const sortValue = (value: AiTableCell | undefined) => {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return value;
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) return Date.parse(value);
  const n = Number(value);
  return Number.isFinite(n) && value.trim() !== "" ? n : value;
};

/**
 * The preview's row order: the table's declared sort (or the kind's), applied only when every row is loaded, so the
 * preview never reorders a partial page. Returns the sort column key for the header arrow (null = server order).
 */
export function sortPreviewRows(table: PreviewTable): { rows: Array<Record<string, AiTableCell>>; sortedBy: PreviewSortKey | null } {
  const rows = table.previewRows;
  const declared = previewFor(table).sort ?? [];
  // The sort belongs to the table shape it was declared for: when its first key is missing (the aging summary of
  // open_debts has no days late), the server order stands.
  if (!declared.length || !table.columns.some((column) => column.key === declared[0].key)) return { rows, sortedBy: null };
  const keys = declared.filter((sort) => table.columns.some((column) => column.key === sort.key));
  if (!keys.length || rows.length < 2 || rows.length < table.totalRows) return { rows, sortedBy: null };
  if (!rows.some((row) => sortValue(row[keys[0].key]) !== null)) return { rows, sortedBy: null };
  const collator = new Intl.Collator("he", { numeric: true });
  const sorted = rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      for (const sort of keys) {
        const va = sortValue(a.row[sort.key]);
        const vb = sortValue(b.row[sort.key]);
        if (va === null || vb === null) {
          if (va === vb) continue;
          return va === null ? 1 : -1;
        }
        if (sort.presentFirst) continue;
        const diff = typeof va === "number" && typeof vb === "number" ? va - vb : collator.compare(String(va), String(vb));
        if (diff) return sort.dir === "desc" ? -diff : diff;
      }
      return a.index - b.index;
    })
    .map((entry) => entry.row);
  return { rows: sorted, sortedBy: keys[0].presentFirst ? keys[1] ?? null : keys[0] };
}
