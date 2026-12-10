import { z } from "zod";
import type { XlsxColumn, XlsxColumnType, XlsxWorkbookSpec } from "@/lib/export/xlsx";
import type { AiTableCell, AiTableColumn } from "@/lib/ai/tables/types";
import { titleFilename } from "@/lib/ai/tables/filename";
import { AI_CHART_LIMITS as L, type AiChartArtifact, type AiChartKpi, type AiChartPivot, type AiChartPoint, type AiChartSeries, type AiChartType, type AiChartUnit } from "@/lib/ai/charts/types";

/**
 * render_chart: the model's chart request → a validated chart (owner feedback 10 Dec 2026).
 *
 * Trust model (same as tables, admin spec A3): the model sends an ENCODING, not numbers. Either
 *  - `table_id` + columns: the server aggregates the rows of a table this turn read (all rows it holds), or
 *  - inline `categories` / `series` / `kpis`: allowed only when every number appears in this turn's tool results
 *    (rounding tolerance), so a chart can never show a figure no tool returned.
 * zod validates the input (types, caps: points, series, label length, numbers only). The built chart is stored as
 * the export spec { v: "chart", chart } so "הורדה לאקסל" returns exactly the data on screen (§3.7 contract).
 */

export const RENDER_CHART_TOOL = "render_chart";

const TYPES = ["line", "area", "bar", "stacked_bar", "bar_list", "donut", "kpi", "pivot"] as const;
const UNITS = ["money", "count", "percent", "hours", "number"] as const;
const BUCKETS = ["day", "week", "month", "quarter", "year"] as const;

/** What the model may send. Unknown keys are dropped; every number must be finite. */
export const renderChartInput = z.object({
  type: z.enum(TYPES),
  title: z.string().trim().min(1).max(L.titleChars),
  table_id: z.string().trim().max(80).nullish(),
  x: z.string().trim().max(80).nullish(),
  y: z.array(z.string().trim().max(80)).max(L.series).nullish(),
  series_by: z.string().trim().max(80).nullish(),
  aggregate: z.enum(["sum", "count", "avg"]).nullish(),
  time_bucket: z.enum(BUCKETS).nullish(),
  top: z.number().int().min(1).max(30).nullish(),
  x_label: z.string().trim().max(L.labelChars).nullish(),
  y_label: z.string().trim().max(L.labelChars).nullish(),
  categories: z.array(z.string().trim().max(L.labelChars)).max(L.points).nullish(),
  series: z.array(z.object({ label: z.string().trim().min(1).max(L.labelChars), values: z.array(z.number().finite().nullable()).max(L.points) })).max(L.series).nullish(),
  kpis: z.array(z.object({
    label: z.string().trim().min(1).max(L.labelChars),
    value: z.number().finite(),
    compare_value: z.number().finite().nullish(),
    compare_label: z.string().trim().max(L.labelChars).nullish(),
    unit: z.enum(UNITS).nullish(),
    currency: z.string().trim().regex(/^[A-Za-z]{3}$/).nullish(),
  })).max(L.kpis).nullish(),
  unit: z.enum(UNITS).nullish(),
  currency: z.string().trim().regex(/^[A-Za-z]{3}$/).nullish(),
});
export type RenderChartInput = z.infer<typeof renderChartInput>;

/** The OpenAI function tool (Responses API). Descriptions teach when to chart and what to send. */
export const renderChartToolDefinition = {
  type: "function" as const,
  name: RENDER_CHART_TOOL,
  description: [
    "Draw a chart or BI element in the chat, with an Excel download of its data. Call it AFTER a data tool, when a picture answers faster than rows:",
    "a trend over time (line, or area for one cumulative-looking measure; 3+ periods), comparing categories or periods (bar; stacked_bar for parts per period),",
    "a ranking / top N (bar_list), parts of ONE whole with ≤6 parts all positive (donut; never for unrelated measures), 1–4 headline figures with an optional comparison (kpi),",
    "a cross-tab of two dimensions (pivot, e.g. supplier × quarter).",
    "Prefer table_id: the id of a table a tool result gave you (table.id), with x / y / series_by naming its columns by label or key; the server aggregates ALL its rows (aggregate sum by default, time_bucket for dates).",
    "Inline categories/series/kpis only with numbers copied exactly from tool results; anything else is rejected.",
    "Do not chart a single number (use the headline) or a list people will act on row by row (keep the table). At most 2 charts per answer.",
  ].join(" "),
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      type: { type: "string", enum: [...TYPES] },
      title: { type: "string", description: "Hebrew, what and when, e.g. הוצאות למינציה לפי חודש · 1.12.2025–10.12.2026" },
      table_id: { type: ["string", "null"], description: "table.id from a tool result this turn" },
      x: { type: ["string", "null"], description: "Column for categories or dates (pivot: the row dimension)" },
      y: { type: ["array", "null"], items: { type: "string" }, description: "Numeric column(s) to plot" },
      series_by: { type: ["string", "null"], description: "Column whose values become series (pivot: the column dimension)" },
      aggregate: { type: ["string", "null"], enum: ["sum", "count", "avg", null] },
      time_bucket: { type: ["string", "null"], enum: [...BUCKETS, null] },
      top: { type: ["integer", "null"], description: "bar_list / donut: keep the N largest, the rest become אחר" },
      x_label: { type: ["string", "null"] },
      y_label: { type: ["string", "null"], description: "What the measure is, in Hebrew (שיחות, סכום, עבודות), when the column name is generic" },
      categories: { type: ["array", "null"], items: { type: "string" } },
      series: { type: ["array", "null"], items: { type: "object", properties: { label: { type: "string" }, values: { type: "array", items: { type: ["number", "null"] } } }, required: ["label", "values"] } },
      kpis: {
        type: ["array", "null"],
        items: {
          type: "object",
          properties: {
            label: { type: "string" },
            value: { type: "number" },
            compare_value: { type: ["number", "null"] },
            compare_label: { type: ["string", "null"] },
            unit: { type: ["string", "null"], enum: [...UNITS, null] },
            currency: { type: ["string", "null"] },
          },
          required: ["label", "value"],
        },
      },
      unit: { type: ["string", "null"], enum: [...UNITS, null] },
      currency: { type: ["string", "null"], description: "ISO code for money (ILS default)" },
    },
    required: ["type", "title"],
  },
};

/** A table the chart may read: the full rows the server holds for it this turn. */
export type ChartSource = {
  id: string;
  title: string;
  columns: AiTableColumn[];
  rows: Array<Record<string, AiTableCell>>;
  /** The table's single currency, when it has one. */
  currency?: string | null;
  /** The rows here are fewer than the table's (a capped read). */
  partial?: boolean;
};

/** A chart before it is stored (no id / url yet). */
export type BuiltChart = Omit<AiChartArtifact, "id" | "downloadUrl" | "filename" | "generatedAt"> & {
  /** Totals add up (sum / count / inline money): the file gets a SUBTOTAL row. */
  summable: boolean;
  sourceTitle?: string | null;
};

export type ChartResult = { ok: true; chart: BuiltChart } | { ok: false; error: string; hint: string };

const fail = (error: string, hint: string): ChartResult => ({ ok: false, error, hint });

/* ---------- Evidence: numbers the turn's tools returned ---------- */

/** Every finite number (and numeric string) inside a tool result, for the inline-number check. */
export function collectNumbers(value: unknown, out: number[] = [], depth = 0): number[] {
  if (out.length > 50_000 || depth > 8) return out;
  if (typeof value === "number") {
    if (Number.isFinite(value)) out.push(value);
  } else if (typeof value === "string") {
    const clean = value.replace(/[,\s₪$€%]/g, "");
    if (/^-?\d+(?:\.\d+)?$/.test(clean)) out.push(Number(clean));
  } else if (Array.isArray(value)) {
    for (const item of value) collectNumbers(item, out, depth + 1);
  } else if (value && typeof value === "object") {
    for (const item of Object.values(value as Record<string, unknown>)) collectNumbers(item, out, depth + 1);
  }
  return out;
}

/** Is `value` one of the evidence numbers, allowing the model's rounding (±0.5, or 0.5%)? */
export function grounded(value: number, evidence: readonly number[]): boolean {
  if (value === 0) return true;
  for (const known of evidence) {
    const tolerance = Math.max(0.51, Math.abs(known) * 0.005);
    if (Math.abs(value - known) <= tolerance) return true;
    // A percentage given as 0–1 in the data and 0–100 by the model (or the reverse).
    if (Math.abs(known) <= 1 && Math.abs(value - known * 100) <= 0.51) return true;
  }
  return false;
}

/* ---------- Columns ---------- */

const norm = (text: string) => text.replace(/[\s"'״׳*()_-]+/g, "").toLocaleLowerCase("he");

export function resolveColumn(columns: AiTableColumn[], ref: string | null | undefined): AiTableColumn | null {
  if (!ref) return null;
  const want = norm(ref);
  return columns.find((column) => column.key === ref)
    ?? columns.find((column) => norm(column.label) === want || norm(column.key) === want)
    ?? columns.find((column) => norm(column.label).includes(want) || (want.length >= 3 && want.includes(norm(column.label))))
    ?? null;
}

const NUMERIC = new Set(["integer", "decimal", "money", "unit_price", "percent", "hours", "number"]);
const isNumeric = (column: AiTableColumn) => NUMERIC.has(column.type ?? "text");
const isCurrencyColumn = (column: AiTableColumn) => column.key === "currency" || column.key.endsWith("_currency") || column.label === "מטבע";
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})/;
const isDateLike = (column: AiTableColumn, rows: Array<Record<string, AiTableCell>>) => {
  if (column.type === "date" || column.type === "datetime") return true;
  const values = rows.map((row) => row[column.key]).filter((value) => value !== null && value !== undefined && value !== "");
  return values.length > 0 && values.filter((value) => typeof value === "string" && ISO_DAY.test(value)).length / values.length >= 0.8;
};

const unitForColumn = (column: AiTableColumn | null, aggregate: string): AiChartUnit => {
  if (aggregate === "count" || !column) return "count";
  if (column.type === "money" || column.type === "unit_price") return "money";
  if (column.type === "percent") return "percent";
  if (column.type === "hours") return "hours";
  if (column.type === "integer") return "count";
  return "number";
};

const toNumber = (value: AiTableCell): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(String(value).replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
};

/** Columns of raw query rows (no table of their own): numbers, dates, currency codes, the rest text. */
export function inferChartColumns(rows: Array<Record<string, AiTableCell>>): AiTableColumn[] {
  const keys = Array.from(new Set(rows.slice(0, 50).flatMap((row) => Object.keys(row)))).slice(0, 12);
  return keys.map((key) => {
    const values = rows.map((row) => row[key]).filter((value) => value !== null && value !== undefined && value !== "");
    const numeric = values.length > 0 && values.every((value) => typeof value === "number");
    const measure = /^m\d$/.test(key);
    const label = measure ? "ספירה" : key === "currency" ? "מטבע" : key;
    if (numeric) return { key, label, type: values.every((value) => Number.isInteger(value)) ? "integer" : "decimal", sum: true };
    if (values.length && values.every((value) => typeof value === "string" && ISO_DAY.test(value))) return { key, label, type: "date" };
    return { key, label, type: "text" };
  });
}

/* ---------- Time buckets ---------- */

const HE_MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];

/** A sortable key and the Hebrew label of a date's bucket. */
const jerusalemDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" });

export function bucketOf(raw: string, bucket: (typeof BUCKETS)[number]): { key: string; label: string } | null {
  // A timestamp counts on its Israeli calendar day (23:30 UTC on the 9th is the 10th in Jerusalem).
  const timed = /T\d{2}:\d{2}/.test(raw) && Number.isFinite(Date.parse(raw));
  const iso = timed ? jerusalemDay.format(new Date(raw)) : raw;
  const match = ISO_DAY.exec(iso);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (bucket === "year") return { key: `${year}`, label: `${year}` };
  if (bucket === "quarter") {
    const quarter = Math.floor((month - 1) / 3) + 1;
    return { key: `${year}-Q${quarter}`, label: `רבעון ${quarter} ${year}` };
  }
  if (bucket === "month") return { key: `${year}-${String(month).padStart(2, "0")}`, label: `${HE_MONTHS[month - 1]} ${year}` };
  const date = new Date(Date.UTC(year, month - 1, day));
  if (bucket === "week") {
    // Israeli weeks start on Sunday.
    date.setUTCDate(date.getUTCDate() - date.getUTCDay());
  }
  const key = date.toISOString().slice(0, 10);
  const label = `${date.getUTCDate()}.${date.getUTCMonth() + 1}.${date.getUTCFullYear()}`;
  return { key, label: bucket === "week" ? `שבוע ${label}` : label };
}

const defaultBucket = (values: string[]): (typeof BUCKETS)[number] => {
  const days = values.map((value) => Date.parse(value.slice(0, 10))).filter(Number.isFinite);
  if (!days.length) return "month";
  const span = (Math.max(...days) - Math.min(...days)) / 86_400_000;
  if (span <= 31) return "day";
  if (span <= 120) return "week";
  if (span <= 3 * 366) return "month";
  return "year";
};

/* ---------- Building ---------- */

const OTHER = "אחר";
const clipLabel = (text: string) => (text.length > L.labelChars ? `${text.slice(0, L.labelChars - 1)}…` : text);

/** Points ranked by their total, capped at `keep`; the rest become one "אחר" point when totals add up. */
function rankPoints(points: AiChartPoint[], keep: number, additive: boolean): { points: AiChartPoint[]; cut: number } {
  const total = (point: AiChartPoint) => point.values.reduce<number>((sum, value) => sum + Math.abs(value ?? 0), 0);
  const sorted = [...points].sort((a, b) => total(b) - total(a));
  if (sorted.length <= keep) return { points: sorted, cut: 0 };
  const head = sorted.slice(0, additive ? keep - 1 : keep);
  const rest = sorted.slice(head.length);
  if (!additive) return { points: head, cut: rest.length };
  const other: AiChartPoint = { x: OTHER, values: head[0].values.map((_, index) => rest.reduce((sum, point) => sum + (point.values[index] ?? 0), 0)) };
  return { points: [...head, other], cut: rest.length };
}

/** Fix the chart type to what the data can honestly show (a line needs time and 3+ points, a donut parts of a whole). */
function settleType(type: AiChartType, xType: "time" | "category", points: AiChartPoint[], series: AiChartSeries[], unit: AiChartUnit, additive: boolean): AiChartType {
  if ((type === "line" || type === "area") && (xType !== "time" || points.length < 3)) return "bar";
  if (type === "stacked_bar" && series.length < 2) return "bar";
  if (type === "donut") {
    const parts = series.length === 1 && additive && unit !== "percent" && points.every((point) => (point.values[0] ?? 0) >= 0) && points.length >= 2;
    return parts ? "donut" : "bar_list";
  }
  if (type === "bar_list" && series.length > 1) return "bar";
  return type;
}

type Agg = "sum" | "count" | "avg";

function aggregateRows(
  rows: Array<Record<string, AiTableCell>>,
  xOf: (row: Record<string, AiTableCell>) => { key: string; label: string } | null,
  seriesOf: (row: Record<string, AiTableCell>) => string,
  valueOf: (row: Record<string, AiTableCell>) => number | null,
  aggregate: Agg,
) {
  const cells = new Map<string, Map<string, { sum: number; count: number }>>();
  const labels = new Map<string, string>();
  for (const row of rows) {
    const x = xOf(row);
    if (!x) continue;
    const value = aggregate === "count" ? 1 : valueOf(row);
    if (value === null) continue;
    labels.set(x.key, x.label);
    const bySeries = cells.get(x.key) ?? new Map<string, { sum: number; count: number }>();
    const series = seriesOf(row);
    const cell = bySeries.get(series) ?? { sum: 0, count: 0 };
    cell.sum += value;
    cell.count += 1;
    bySeries.set(series, cell);
    cells.set(x.key, bySeries);
  }
  const read = (cell?: { sum: number; count: number }) => (!cell ? null : aggregate === "avg" ? cell.sum / Math.max(1, cell.count) : cell.sum);
  return { cells, labels, read };
}

const round = (value: number | null, unit: AiChartUnit) => (value === null ? null : unit === "count" ? Math.round(value * 100) / 100 : Math.round(value * 100) / 100);

function fromTable(input: RenderChartInput, source: ChartSource): ChartResult {
  const columns = source.columns;
  const available = columns.map((column) => column.label).join(", ");
  const aggregate: Agg = input.aggregate ?? "sum";
  const rows = source.rows;
  if (!rows.length) return fail("CHART_NO_ROWS", "The table has no rows; answer in the headline instead of a chart.");

  // KPIs from a table: one figure per y column over all rows.
  if (input.type === "kpi") {
    const ys = (input.y ?? []).map((ref) => resolveColumn(columns, ref));
    if (!ys.length || ys.some((column) => !column || !isNumeric(column))) return fail("CHART_COLUMN_UNKNOWN", `kpi from a table needs numeric y columns. Columns: ${available}`);
    const kpis: AiChartKpi[] = (ys as AiTableColumn[]).slice(0, L.kpis).map((column) => {
      const values = rows.map((row) => toNumber(row[column.key])).filter((value): value is number => value !== null);
      const value = aggregate === "count" ? rows.length : aggregate === "avg" ? values.reduce((a, b) => a + b, 0) / Math.max(1, values.length) : values.reduce((a, b) => a + b, 0);
      return { label: clipLabel(column.label), value: round(value, "number"), unit: unitForColumn(column, aggregate), ...(column.currency ?? source.currency ? { currency: (column.currency ?? source.currency) as string } : {}) };
    });
    return { ok: true, chart: { type: "kpi", title: input.title, xLabel: "מדד", xType: "category", unit: kpis[0]?.unit ?? "number", series: [], points: [], kpis, sourceTableId: source.id, sourceTitle: source.title, note: null, rows: kpis.length, columns: 2, summable: false } };
  }

  if (input.x && !resolveColumn(columns, input.x)) return fail("CHART_COLUMN_UNKNOWN", `x "${input.x}" is not a column. Columns: ${available}`);
  const xColumn = resolveColumn(columns, input.x) ?? columns.find((column) => !isNumeric(column) && !isCurrencyColumn(column)) ?? null;
  if (!xColumn) return fail("CHART_COLUMN_UNKNOWN", `x must name a column. Columns: ${available}`);
  let yColumns = (input.y ?? []).map((ref) => resolveColumn(columns, ref));
  if (yColumns.some((column) => !column)) return fail("CHART_COLUMN_UNKNOWN", `Every y must name a numeric column. Columns: ${available}`);
  if (!yColumns.length && aggregate !== "count") {
    const firstNumeric = columns.find((column) => isNumeric(column) && column !== xColumn);
    if (!firstNumeric) return fail("CHART_COLUMN_UNKNOWN", `No numeric column to plot; use aggregate count. Columns: ${available}`);
    yColumns = [firstNumeric];
  }
  if (yColumns.some((column) => column && !isNumeric(column))) return fail("CHART_NOT_NUMERIC", `y columns must be numeric (amounts, counts, hours, %). Columns: ${available}`);
  let seriesColumn = resolveColumn(columns, input.series_by);
  if (input.series_by && !seriesColumn) return fail("CHART_COLUMN_UNKNOWN", `series_by must name a column. Columns: ${available}`);

  const notes: string[] = [];
  let working = rows;
  const ys = yColumns as AiTableColumn[];
  const money = ys.some((column) => column.type === "money" || column.type === "unit_price");
  const currencyColumn = columns.find(isCurrencyColumn) ?? null;
  let chartCurrency: string | undefined = (ys[0]?.currency ?? source.currency ?? undefined) || undefined;
  if (money && currencyColumn && !ys.every((column) => column.fixedCurrency)) {
    const currencies = new Map<string, number>();
    for (const row of rows) {
      const code = String(row[currencyColumn.key] ?? "ILS").trim().toUpperCase() || "ILS";
      currencies.set(code, (currencies.get(code) ?? 0) + 1);
    }
    if (currencies.size > 1) {
      if (!seriesColumn && input.type !== "pivot") {
        // Never add shekels to dollars: one series per currency.
        seriesColumn = currencyColumn;
        notes.push("סכומים לפי מטבע; מטבעות שונים לא מחוברים.");
      } else if (seriesColumn !== currencyColumn) {
        const main = [...currencies.entries()].sort((a, b) => b[1] - a[1])[0][0];
        working = rows.filter((row) => (String(row[currencyColumn.key] ?? "ILS").trim().toUpperCase() || "ILS") === main);
        notes.push(`רק סכומים ב-${main === "ILS" ? "₪" : main}; ${rows.length - working.length} שורות במטבע אחר לא נכללו.`);
        chartCurrency = main;
      }
    } else if (currencies.size === 1) chartCurrency = [...currencies.keys()][0];
  }

  const dated = isDateLike(xColumn, working);
  const bucket = dated ? input.time_bucket ?? defaultBucket(working.map((row) => String(row[xColumn.key] ?? "")).filter(Boolean)) : null;
  const xOf = (row: Record<string, AiTableCell>) => {
    const raw = row[xColumn.key];
    if (raw === null || raw === undefined || raw === "") return dated ? null : { key: "—", label: "ללא" };
    if (dated && bucket) return bucketOf(String(raw), bucket);
    const label = clipLabel(String(raw).trim());
    return { key: label, label };
  };
  const unit = unitForColumn(ys[0] ?? null, aggregate);
  const additive = aggregate !== "avg" && unit !== "percent";
  const xLabel = input.x_label || (bucket ? { day: "יום", week: "שבוע", month: "חודש", quarter: "רבעון", year: "שנה" }[bucket] : xColumn.label);

  // Pivot: x = rows, series_by = columns, first y = value.
  if (input.type === "pivot") {
    if (!seriesColumn) return fail("CHART_PIVOT_NEEDS_COLUMNS", `pivot needs x (rows) and series_by (columns). Columns: ${available}`);
    const colColumn = seriesColumn;
    const colDated = isDateLike(colColumn, working);
    const colBucket = colDated ? input.time_bucket ?? defaultBucket(working.map((row) => String(row[colColumn.key] ?? "")).filter(Boolean)) : null;
    const colOf = (row: Record<string, AiTableCell>) => {
      const raw = row[colColumn.key];
      if (raw === null || raw === undefined || raw === "") return "ללא";
      return colDated && colBucket ? bucketOf(String(raw), colBucket)?.label ?? "ללא" : clipLabel(String(raw).trim());
    };
    const colKeys = new Map<string, string>();
    for (const row of working) {
      const raw = row[colColumn.key];
      const label = colOf(row);
      colKeys.set(label, colDated && colBucket && raw ? bucketOf(String(raw), colBucket)?.key ?? label : label);
    }
    const { cells, labels, read } = aggregateRows(working, xOf, colOf, (row) => (ys[0] ? toNumber(row[ys[0].key]) : null), aggregate);
    const rowTotals = [...cells.entries()].map(([key, bySeries]) => ({ key, total: [...bySeries.values()].reduce((sum, cell) => sum + Math.abs(cell.sum), 0) }));
    const rowKeys = (dated ? rowTotals.sort((a, b) => a.key.localeCompare(b.key)) : rowTotals.sort((a, b) => b.total - a.total)).slice(0, L.pivotRows).map((entry) => entry.key);
    const colTotals = new Map<string, number>();
    for (const bySeries of cells.values()) for (const [col, cell] of bySeries) colTotals.set(col, (colTotals.get(col) ?? 0) + Math.abs(cell.sum));
    const cols = [...colTotals.keys()]
      .sort((a, b) => (colDated ? (colKeys.get(a) ?? a).localeCompare(colKeys.get(b) ?? b) : (colTotals.get(b) ?? 0) - (colTotals.get(a) ?? 0)))
      .slice(0, L.pivotCols);
    if (rowTotals.length > L.pivotRows) notes.push(`${L.pivotRows} השורות הגדולות מתוך ${rowTotals.length}.`);
    if (colTotals.size > L.pivotCols) notes.push(`${L.pivotCols} עמודות מתוך ${colTotals.size}.`);
    const pivot: AiChartPivot = {
      rowLabel: xLabel,
      colLabel: colColumn.label,
      rows: rowKeys.map((key) => labels.get(key) ?? key),
      cols,
      cells: rowKeys.map((key) => cols.map((col) => round(read(cells.get(key)?.get(col)), unit))),
    };
    return {
      ok: true,
      chart: { type: "pivot", title: input.title, xLabel, xType: dated ? "time" : "category", unit, ...(chartCurrency ? { currency: chartCurrency } : {}), series: [], points: [], pivot, sourceTableId: source.id, sourceTitle: source.title, note: [...notes, source.partial ? "הטבלה שממנה נבנה הגרף מוגבלת במספר שורות." : null].filter(Boolean).join(" ") || null, rows: pivot.rows.length, columns: pivot.cols.length + 1, summable: additive },
    };
  }

  // Series: the series_by values (ranked, the rest in "אחר"), else one series per y column.
  let series: AiChartSeries[];
  let seriesOf: (row: Record<string, AiTableCell>) => string;
  let valueOf: (row: Record<string, AiTableCell>) => number | null;
  if (seriesColumn) {
    const totals = new Map<string, number>();
    const label = (row: Record<string, AiTableCell>) => clipLabel(String(row[seriesColumn!.key] ?? "").trim() || "ללא");
    for (const row of working) totals.set(label(row), (totals.get(label(row)) ?? 0) + Math.abs(aggregate === "count" ? 1 : toNumber(row[ys[0]?.key ?? ""]) ?? 0));
    const ranked = [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
    const keep = ranked.length > L.series ? ranked.slice(0, L.series - 1) : ranked;
    const isCurrency = seriesColumn === currencyColumn;
    series = [...keep, ...(ranked.length > keep.length ? [OTHER] : [])].map((name, index) => ({
      key: `s${index}`,
      label: isCurrency ? currencyName(name) : name,
      ...(isCurrency ? { currency: name === "ללא" ? "ILS" : name } : {}),
    }));
    const index = new Map(keep.map((name, i) => [name, `s${i}`]));
    seriesOf = (row) => index.get(label(row)) ?? `s${keep.length}`;
    valueOf = (row) => (ys[0] ? toNumber(row[ys[0].key]) : null);
    if (ranked.length > keep.length) notes.push(`${keep.length} הסדרות הגדולות; השאר ב"אחר".`);
  } else {
    series = (ys.length ? ys : [null]).map((column, index) => ({ key: `s${index}`, label: (ys.length <= 1 && input.y_label) || (column ? column.label : "מספר שורות"), ...(column?.currency ? { currency: column.currency } : {}) }));
    seriesOf = () => "s0";
    valueOf = (row) => (ys[0] ? toNumber(row[ys[0].key]) : null);
  }

  let points: AiChartPoint[];
  if (seriesColumn || ys.length <= 1) {
    const { cells, labels, read } = aggregateRows(working, xOf, seriesOf, valueOf, aggregate);
    points = [...cells.entries()].map(([key, bySeries]) => ({ x: labels.get(key) ?? key, values: series.map((entry) => round(read(bySeries.get(entry.key)), unit)), key } as AiChartPoint & { key: string }));
    if (dated) points.sort((a, b) => ((a as AiChartPoint & { key: string }).key).localeCompare((b as AiChartPoint & { key: string }).key));
  } else {
    // Several y columns: one aggregation per column.
    const perColumn = ys.map((column) => aggregateRows(working, xOf, () => "s0", (row) => toNumber(row[column.key]), aggregate));
    const keys = new Set<string>();
    perColumn.forEach((entry) => entry.cells.forEach((_, key) => keys.add(key)));
    const labels = new Map<string, string>();
    perColumn.forEach((entry) => entry.labels.forEach((value, key) => labels.set(key, value)));
    points = [...keys].map((key) => ({ x: labels.get(key) ?? key, values: perColumn.map((entry) => round(entry.read(entry.cells.get(key)?.get("s0")), unit)), key } as AiChartPoint & { key: string }));
    if (dated) points.sort((a, b) => ((a as AiChartPoint & { key: string }).key).localeCompare((b as AiChartPoint & { key: string }).key));
  }
  points = points.map(({ x, values }) => ({ x, values }));
  if (unit === "percent" && points.every((point) => point.values.every((value) => value === null || Math.abs(value) <= 1))) {
    points = points.map((point) => ({ ...point, values: point.values.map((value) => (value === null ? null : Math.round(value * 1000) / 10)) }));
  }
  if (!points.length) return fail("CHART_NO_POINTS", "Nothing to plot with these columns.");

  const xType: "time" | "category" = dated ? "time" : "category";
  let type = settleType(input.type, xType, points, series, unit, additive);
  if (xType === "category") {
    const keep = type === "donut" ? Math.min(input.top ?? L.slices, L.slices) : type === "bar_list" ? Math.min(input.top ?? L.listRows, L.listRows) : Math.min(input.top ?? 30, 30);
    const ranked = rankPoints(points, keep, additive && type !== "bar");
    if (ranked.cut) notes.push(type === "bar" ? `${ranked.points.length} הגדולים מתוך ${points.length}.` : `${ranked.points.length - 1} הגדולים; ${ranked.cut} נוספים ב"אחר".`);
    points = ranked.points;
    type = settleType(type, xType, points, series, unit, additive);
  } else if (points.length > L.points) {
    notes.push(`${L.points} התקופות האחרונות מתוך ${points.length}.`);
    points = points.slice(-L.points);
  }
  if (source.partial) notes.push("הטבלה שממנה נבנה הגרף מוגבלת במספר שורות; ייתכן שחסרות תקופות.");

  return {
    ok: true,
    chart: {
      type,
      title: input.title,
      xLabel,
      xType,
      unit,
      // Per-currency series carry their own currency; otherwise the chart has one.
      ...(chartCurrency && !(seriesColumn && seriesColumn === currencyColumn) ? { currency: chartCurrency } : {}),
      series,
      points,
      sourceTableId: source.id,
      sourceTitle: source.title,
      note: notes.join(" ") || null,
      rows: points.length,
      columns: series.length + 1,
      summable: additive,
    },
  };
}

const CURRENCY_NAMES: Record<string, string> = { ILS: "₪ שקל", NIS: "₪ שקל", USD: "$ דולר", EUR: "€ אירו", GBP: "£ ליש״ט" };
const currencyName = (code: string) => CURRENCY_NAMES[code.toUpperCase()] ?? code;

function fromInline(input: RenderChartInput, evidence: readonly number[]): ChartResult {
  const unit: AiChartUnit = input.unit ?? "number";
  const currency = input.currency?.toUpperCase();
  if (input.type === "kpi") {
    const kpis = input.kpis ?? [];
    if (!kpis.length) return fail("CHART_NO_DATA", "kpi needs kpis [{label, value, compare_value?}] or table_id + y.");
    const numbers = kpis.flatMap((kpi) => [kpi.value, ...(typeof kpi.compare_value === "number" ? [kpi.compare_value] : [])]);
    const loose = numbers.filter((value) => !grounded(value, evidence));
    if (loose.length) return fail("CHART_VALUES_NOT_IN_RESULTS", `These numbers are not in this turn's tool results: ${loose.slice(0, 5).join(", ")}. Copy figures exactly from a tool result, or pass table_id.`);
    const built: AiChartKpi[] = kpis.map((kpi) => {
      const compare = typeof kpi.compare_value === "number" ? kpi.compare_value : null;
      return {
        label: clipLabel(kpi.label),
        value: kpi.value,
        unit: kpi.unit ?? unit,
        ...((kpi.currency ?? currency) ? { currency: (kpi.currency ?? currency)!.toUpperCase() } : {}),
        compareValue: compare,
        compareLabel: kpi.compare_label ?? null,
        // Computed here, never taken from the model.
        deltaPct: compare !== null && compare !== 0 ? Math.round(((kpi.value - compare) / Math.abs(compare)) * 1000) / 10 : null,
      };
    });
    return { ok: true, chart: { type: "kpi", title: input.title, xLabel: "מדד", xType: "category", unit: built[0].unit, ...(currency ? { currency } : {}), series: [], points: [], kpis: built, sourceTableId: null, note: null, rows: built.length, columns: 2, summable: false } };
  }
  const categories = input.categories ?? [];
  const seriesInput = input.series ?? [];
  if (!categories.length || !seriesInput.length) return fail("CHART_NO_DATA", "Pass table_id with x/y columns (preferred), or categories with series of equal length.");
  if (seriesInput.some((entry) => entry.values.length !== categories.length)) return fail("CHART_SHAPE", "Every series needs one value per category.");
  const values = seriesInput.flatMap((entry) => entry.values.filter((value): value is number => value !== null));
  const loose = values.filter((value) => !grounded(value, evidence));
  if (loose.length) return fail("CHART_VALUES_NOT_IN_RESULTS", `These numbers are not in this turn's tool results: ${loose.slice(0, 5).join(", ")}. Pass table_id so the server reads the rows, or copy figures exactly.`);
  const series: AiChartSeries[] = seriesInput.map((entry, index) => ({ key: `s${index}`, label: clipLabel(entry.label), ...(currency ? { currency } : {}) }));
  const timeish = categories.every((category) => /\d{4}|ינואר|פברואר|מרץ|אפריל|מאי|יוני|יולי|אוגוסט|ספטמבר|אוקטובר|נובמבר|דצמבר|רבעון|שבוע/.test(category));
  const xType: "time" | "category" = timeish ? "time" : "category";
  let points: AiChartPoint[] = categories.map((category, index) => ({ x: clipLabel(category || "ללא"), values: seriesInput.map((entry) => entry.values[index]) }));
  const additive = unit !== "percent";
  if (input.type === "pivot") {
    const pivot: AiChartPivot = { rowLabel: input.x_label ?? "", colLabel: "", rows: points.map((point) => point.x).slice(0, L.pivotRows), cols: series.map((entry) => entry.label).slice(0, L.pivotCols), cells: points.slice(0, L.pivotRows).map((point) => point.values.slice(0, L.pivotCols)) };
    return { ok: true, chart: { type: "pivot", title: input.title, xLabel: input.x_label ?? "", xType, unit, ...(currency ? { currency } : {}), series: [], points: [], pivot, sourceTableId: null, note: null, rows: pivot.rows.length, columns: pivot.cols.length + 1, summable: additive } };
  }
  let type = settleType(input.type, xType, points, series, unit, additive);
  if (xType === "category" && (type === "bar_list" || type === "donut")) {
    const ranked = rankPoints(points, type === "donut" ? L.slices : L.listRows, additive);
    points = ranked.points;
    type = settleType(type, xType, points, series, unit, additive);
  }
  return { ok: true, chart: { type, title: input.title, xLabel: input.x_label ?? (xType === "time" ? "תקופה" : ""), xType, unit, ...(currency ? { currency } : {}), series, points, sourceTableId: null, note: null, rows: points.length, columns: series.length + 1, summable: additive } };
}

/**
 * Validate and build. `tables` are the tables this turn built (newest last); `evidence` the numbers its tool
 * results returned. Never throws: a bad request comes back as { ok: false, error, hint } for the model to retry.
 */
export function buildChart(raw: unknown, context: { tables: ChartSource[]; evidence: readonly number[] }): ChartResult {
  const parsed = renderChartInput.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return fail("CHART_INPUT_INVALID", `${issue?.path.join(".") || "input"}: ${issue?.message ?? "invalid"}. Caps: ${L.points} points, ${L.series} series, ${L.kpis} kpis, numbers only.`);
  }
  const input = parsed.data;
  const wantsInline = Boolean(input.categories?.length || input.series?.length || (input.type === "kpi" && input.kpis?.length));
  if (input.table_id || (!wantsInline && context.tables.length)) {
    const source = input.table_id
      ? context.tables.find((table) => table.id === input.table_id) ?? (context.tables.length === 1 && !wantsInline ? context.tables[0] : null)
      : context.tables.at(-1) ?? null;
    if (!source) return fail("CHART_TABLE_UNKNOWN", `table_id must be a table.id from this turn: ${context.tables.map((table) => `${table.id} (${table.title})`).join("; ") || "no table yet: call a data tool first"}.`);
    return fromTable(input, source);
  }
  return fromInline(input, context.evidence);
}

/* ---------- Storage and export ---------- */

const storedChart = z.object({
  type: z.enum(TYPES),
  title: z.string().max(200),
  xLabel: z.string().max(80),
  xType: z.enum(["time", "category"]),
  unit: z.enum(UNITS),
  currency: z.string().max(8).optional(),
  series: z.array(z.object({ key: z.string().max(8), label: z.string().max(80), currency: z.string().max(8).optional() })).max(L.series),
  points: z.array(z.object({ x: z.string().max(80), values: z.array(z.number().finite().nullable()).max(L.series) })).max(L.points),
  kpis: z.array(z.object({ label: z.string().max(80), value: z.number().finite().nullable(), unit: z.enum(UNITS), currency: z.string().max(8).optional(), compareValue: z.number().finite().nullish(), compareLabel: z.string().max(80).nullish(), deltaPct: z.number().finite().nullish() })).max(L.kpis).optional(),
  pivot: z.object({ rowLabel: z.string().max(80), colLabel: z.string().max(80), rows: z.array(z.string().max(80)).max(L.pivotRows), cols: z.array(z.string().max(80)).max(L.pivotCols), cells: z.array(z.array(z.number().finite().nullable()).max(L.pivotCols)).max(L.pivotRows) }).optional(),
  sourceTableId: z.string().max(80).nullish(),
  sourceTitle: z.string().max(200).nullish(),
  note: z.string().max(400).nullish(),
  rows: z.number().int().min(0),
  columns: z.number().int().min(0),
  summable: z.boolean(),
});

export const CHART_SPEC_VERSION = "chart";

/** The ai_table_exports spec of a chart: the data it shows (≤16 kB by the caps), never re-run. */
export function chartExportSpec(chart: BuiltChart): Record<string, unknown> {
  return { v: CHART_SPEC_VERSION, chart: JSON.parse(JSON.stringify(chart)) as Record<string, unknown> };
}

export function parseStoredChart(spec: Record<string, unknown>): BuiltChart | null {
  if (spec.v !== CHART_SPEC_VERSION) return null;
  const parsed = storedChart.safeParse(spec.chart);
  return parsed.success ? (parsed.data as BuiltChart) : null;
}

/** The artifact the browser gets. */
export function chartArtifact(chart: BuiltChart, saved: { id: string }, options: { downloadBase?: string; now?: Date } = {}): AiChartArtifact {
  const { summable: _summable, sourceTitle: _sourceTitle, ...rest } = chart;
  void _summable;
  void _sourceTitle;
  return {
    ...rest,
    id: saved.id,
    downloadUrl: `${options.downloadBase ?? "/api/admin/ai/tables"}/${saved.id}?format=xlsx`,
    filename: titleFilename(chart.title, options.now),
    generatedAt: (options.now ?? new Date()).toISOString(),
  };
}

const xlsxType = (unit: AiChartUnit): XlsxColumnType => (unit === "money" ? "money" : unit === "count" ? "integer" : unit === "percent" ? "percent" : unit === "hours" ? "hours" : "decimal");
/** The xlsx percent format is 0.0% of a fraction; the chart holds 39 for 39%. */
const cellFor = (unit: AiChartUnit, value: number | null | undefined) => (value === null || value === undefined ? null : unit === "percent" ? value / 100 : value);
const UNIT_WORDS: Record<AiChartUnit, string> = { money: "סכום", count: "כמות", percent: "אחוז", hours: "שעות", number: "מספר" };

/** §3.7 workbook of a chart: the data sheet (header row 1, SUBTOTAL totals when the values add up) and "פרטים". */
export function chartWorkbook(chart: BuiltChart, meta: { generatedBy?: string | null; now?: Date } = {}): XlsxWorkbookSpec {
  const details = {
    title: chart.title,
    generatedAt: meta.now ?? new Date(),
    generatedBy: meta.generatedBy ?? null,
    source: chart.sourceTitle ? `גרף בתשובת שאלו, מתוך: ${chart.sourceTitle}` : "גרף בתשובת שאלו",
    rowCount: chart.rows,
    caveats: [chart.note, "הנתונים כפי שהוצגו בגרף בשיחה."].filter((line): line is string => Boolean(line)),
  };
  if (chart.type === "kpi") {
    const columns: XlsxColumn[] = [
      { key: "label", label: "מדד", type: "text" },
      { key: "value", label: "ערך", type: "decimal" },
      { key: "unit", label: "יחידה", type: "text" },
      { key: "compare", label: "השוואה", type: "decimal" },
      { key: "compareLabel", label: "מול", type: "text" },
      { key: "delta", label: "שינוי", type: "percent" },
    ];
    const rows = (chart.kpis ?? []).map((kpi) => ({
      label: kpi.label,
      value: kpi.unit === "percent" ? kpi.value : kpi.value,
      unit: kpi.unit === "money" ? (kpi.currency && kpi.currency !== "ILS" ? kpi.currency : "₪") : UNIT_WORDS[kpi.unit],
      compare: kpi.compareValue ?? null,
      compareLabel: kpi.compareLabel ?? null,
      delta: typeof kpi.deltaPct === "number" ? kpi.deltaPct / 100 : null,
    }));
    return { sheets: [{ name: "מדדים", columns, rows, totals: false }], details };
  }
  if (chart.type === "pivot" && chart.pivot) {
    const pivot = chart.pivot;
    const columns: XlsxColumn[] = [
      { key: "row", label: pivot.rowLabel || "שורה", type: "text" },
      ...pivot.cols.map((col, index) => ({ key: `c${index}`, label: col, type: xlsxType(chart.unit), ...(chart.unit === "money" ? { currency: chart.currency ?? "ILS" } : {}), sum: chart.summable })),
      ...(chart.summable ? [{ key: "total", label: "סה״כ שורה", type: xlsxType(chart.unit), ...(chart.unit === "money" ? { currency: chart.currency ?? "ILS" } : {}), sum: true } as XlsxColumn] : []),
    ];
    const rows = pivot.rows.map((row, r) => ({
      row,
      ...Object.fromEntries(pivot.cols.map((_, c) => [`c${c}`, cellFor(chart.unit, pivot.cells[r]?.[c])])),
      ...(chart.summable ? { total: cellFor(chart.unit, pivot.cells[r]?.reduce<number>((sum, value) => sum + (value ?? 0), 0)) } : {}),
    }));
    return { sheets: [{ name: "טבלת ציר", columns, rows }], details };
  }
  const columns: XlsxColumn[] = [
    { key: "x", label: chart.xLabel || "קטגוריה", type: "text" },
    ...chart.series.map((series, index) => ({
      key: `s${index}`,
      label: series.label,
      type: xlsxType(chart.unit),
      ...(chart.unit === "money" ? { currency: series.currency ?? chart.currency ?? "ILS" } : {}),
      sum: chart.summable,
    })),
  ];
  const rows = chart.points.map((point) => ({ x: point.x, ...Object.fromEntries(chart.series.map((_, index) => [`s${index}`, cellFor(chart.unit, point.values[index])])) }));
  return { sheets: [{ name: "נתוני הגרף", columns, rows }], details };
}

/* ---------- When the user asked for a chart and the model drew none ---------- */

/** "עם גרף", "תרשים", "גרפית", "chart", "מגמה". */
export const CHART_INTENT = /גרף|גרפ|תרשים|דיאגרמ|chart|graph|ויזואל|מגמה|טרנד/i;
export const hasChartIntent = (text: string) => CHART_INTENT.test(text);

/**
 * The server's own chart of a table (the user asked for a chart, the model did not draw one): the first date or
 * text column against the first numeric column, bar for categories, line for dates. null when nothing fits.
 */
export function autoChartInput(source: ChartSource, question: string): RenderChartInput | null {
  const numeric = source.columns.find((column) => isNumeric(column) && (column.type === "money" || column.sum)) ?? source.columns.find(isNumeric);
  if (!numeric) return null;
  const dateColumn = source.columns.find((column) => isDateLike(column, source.rows));
  const textColumn = source.columns.find((column) => !isNumeric(column) && !isCurrencyColumn(column) && column !== dateColumn);
  const x = dateColumn ?? textColumn;
  if (!x) return null;
  const monthly = /חודש|חודשי/.test(question);
  return {
    type: dateColumn ? "bar" : "bar_list",
    title: `${source.title.split(" · ")[0]} · ${numeric.label}`.slice(0, L.titleChars),
    table_id: source.id,
    x: x.key,
    y: [numeric.key],
    aggregate: "sum",
    ...(dateColumn ? { time_bucket: monthly ? "month" : null } : {}),
  };
}
