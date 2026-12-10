/**
 * A chart attached to an AI answer (owner feedback 10 Dec: "draw charts and BI elements inside the chat").
 * Client-safe: no server imports. The server builds it (lib/ai/charts/build.ts) from a table this turn read, or
 * from numbers the turn's tool results contain; the model never supplies a number the tools did not return.
 * Every chart has an Excel download of exactly the data it shows (`downloadUrl`, xlsx contract §3.7).
 */

/**
 * line / area: a trend over time (3–60 points). bar: columns per category or period. stacked_bar: the same with
 * series stacked. bar_list: a ranked horizontal list (top N). donut: parts of one whole (≤6 slices, all ≥0).
 * kpi: a row of 1–4 figures with an optional comparison. pivot: a cross-tab (rows × columns) with heat shading.
 */
export type AiChartType = "line" | "area" | "bar" | "stacked_bar" | "bar_list" | "donut" | "kpi" | "pivot";

/** How values read: money in `currency`, a count, a percentage (39 = 39%), hours, or a plain number. */
export type AiChartUnit = "money" | "count" | "percent" | "hours" | "number";

export type AiChartSeries = { key: string; label: string; currency?: string };

/** One category / period; `values` line up with `series`. */
export type AiChartPoint = { x: string; values: Array<number | null> };

export type AiChartKpi = {
  label: string;
  value: number | null;
  unit: AiChartUnit;
  currency?: string;
  /** The comparison figure ("חודש שעבר") and the server-computed change in percent. */
  compareValue?: number | null;
  compareLabel?: string | null;
  deltaPct?: number | null;
};

export type AiChartPivot = {
  rowLabel: string;
  colLabel: string;
  rows: string[];
  cols: string[];
  /** cells[row][col] */
  cells: Array<Array<number | null>>;
};

export type AiChartArtifact = {
  /** The export id (ai_table_exports). */
  id: string;
  type: AiChartType;
  title: string;
  xLabel: string;
  /** "time" axes read left to right (dates), "category" axes are ranked. */
  xType: "time" | "category";
  unit: AiChartUnit;
  /** Currency of money values when it is one for the whole chart (ILS when omitted). */
  currency?: string;
  series: AiChartSeries[];
  points: AiChartPoint[];
  kpis?: AiChartKpi[];
  pivot?: AiChartPivot;
  /** The table this chart was drawn from (the answer shows it under "טבלה"). */
  sourceTableId?: string | null;
  /** One muted line ("סכומים לפי מטבע", "10 הגדולים, השאר ב'אחר'"). */
  note?: string | null;
  downloadUrl: string;
  /** The Hebrew file name of the download ("הוצאות למינציה לפי חודש 1.1.2026–10.12.2026.xlsx"). */
  filename: string;
  /** Size of the downloadable dataset (export card: "12 שורות × 2 עמודות"). */
  rows: number;
  columns: number;
  generatedAt: string;
};

/** Caps (validated by the server; the client never trusts more). */
export const AI_CHART_LIMITS = {
  /** line / area / bar / stacked_bar points. */
  points: 60,
  /** bar_list rows (the rest go to "אחר"). */
  listRows: 15,
  /** donut slices including "אחר". */
  slices: 6,
  series: 6,
  kpis: 4,
  pivotRows: 20,
  pivotCols: 12,
  labelChars: 40,
  titleChars: 90,
  /** Charts per answer. */
  perAnswer: 2,
} as const;
