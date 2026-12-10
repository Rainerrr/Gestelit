/**
 * תיקי יבוא (admin spec §5.14, §6.5, R7): shapes from GET /api/admin/imports (RPC get_landed_costs) and the
 * comparison with local paper prices (GET /api/admin/paper + the supplier classification). Pure, client-safe.
 */
import type { PaperRow } from "@/lib/paper/summary";
import type { PaperOrigin } from "@/lib/paper/board";
import type { ComponentSource, CostKind, ImportCurrency, LandedDefaults } from "@/lib/landed-cost/calculator";

export type StageSummary = {
  total_ils: number | null;
  per_ton_ils: number | null;
  components?: Partial<Record<Exclude<CostKind, "deposit">, { ils: number | null; source: ComponentSource }>>;
};

export type ImportFileRow = {
  id: string;
  reference: string;
  po_document_no: string | null;
  work_year: number | null;
  supplier_code: number | null;
  supplier_name: string;
  incoterm: string | null;
  origin_port: string;
  paper_type: string | null;
  currency: ImportCurrency;
  fx_rate: number | null;
  fx_date: string | null;
  total_tons: number | null;
  order_date: string | null;
  status: "estimated" | "final";
  port_release_pct_override: number | null;
  notes: string;
  updated_at: string;
  estimated: StageSummary;
  final: StageSummary;
  deposits_excluded_ils: number | null;
  lines_missing_fx: number;
  line_count?: number;
};

export type ImportsPayload = {
  files: ImportFileRow[];
  lines: Array<Record<string, unknown>>;
  defaults: Array<LandedDefaults & { note?: string | null }>;
  suppliers?: { supplier_code: number; supplier_name: string }[];
  truncated: boolean;
};

/** The stage that describes the file now: final numbers once the file is final, else the estimate. */
export const currentStage = (file: ImportFileRow) => (file.status === "final" ? file.final : file.estimated);

/** Landed cost over the goods value, in % ("+18% על הסחורה"). */
export function upliftPct(stage: StageSummary): number | null {
  const goods = stage.components?.goods?.ils;
  if (stage.total_ils == null || goods == null || !(goods > 0)) return null;
  return ((stage.total_ils - goods) / goods) * 100;
}

const yearOf = (file: Pick<ImportFileRow, "order_date" | "work_year">) => (file.order_date ? Number(file.order_date.slice(0, 4)) : file.work_year ?? null);

/**
 * ₪ per ton bought locally per paper family and year: ILS lines with tons from suppliers not classified as import.
 * Unclassified suppliers count as local (most of them are), and the column header says so.
 */
export function localPriceIndex(rows: PaperRow[], originOf: (code: number | null) => PaperOrigin) {
  const index = new Map<string, { amount: number; tons: number }>();
  for (const row of rows) {
    if (originOf(row.supplier_code) === "import" || row.currency !== "ILS" || row.tons == null || !(row.tons > 0) || row.amount == null) continue;
    const key = `${row.paper_type}|${row.year}`;
    const entry = index.get(key) ?? { amount: 0, tons: 0 };
    entry.amount += row.amount;
    entry.tons += row.tons;
    index.set(key, entry);
  }
  return index;
}

/** Local ₪/ton for the file's family in its year (falls back to the year before when that year has none). */
export function localPriceFor(file: Pick<ImportFileRow, "paper_type" | "order_date" | "work_year">, index: Map<string, { amount: number; tons: number }>) {
  const year = yearOf(file);
  if (!file.paper_type || year === null) return null;
  for (const candidate of [year, year - 1]) {
    const entry = index.get(`${file.paper_type.trim()}|${candidate}`);
    if (entry && entry.tons > 0) return { value: entry.amount / entry.tons, year: candidate, tons: entry.tons, amount: entry.amount };
  }
  return null;
}

export const STATE_LABELS: Record<ImportFileRow["status"], string> = { estimated: "הערכה", final: "סופי" };
