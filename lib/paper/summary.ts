// Paper screen v1 (plan 1.7): shared types and pure roll-up, safe for client bundles.
import { hebrewDateRange } from "@/lib/format/hebrew";
import { israelToday } from "@/lib/procurement/range";

export type PaperRow = {
  paper_type: string;
  year: number;
  supplier_code: number | null;
  supplier_name: string | null;
  unit: string | null;
  currency: string;
  line_count: number;
  invoice_count: number;
  item_count: number;
  amount: number | null;
  quantity: number | null;
  weighted_unit_price: number | null;
  tons: number | null;
  unit_missing: boolean;
  unconfirmed_lines: number;
  latest_sync: string | null;
};
export type PaperAnalysis = {
  from: string;
  to: string;
  paperTypeFilter: string;
  rows: PaperRow[];
  rowsTruncated: boolean;
  items: Array<{
    item_code: string;
    item_name: string;
    paper_type: string;
    gsm: number | null;
    in_catalog: boolean;
    needs_confirmation: boolean;
    line_count: number;
  }>;
  paperTypes: string[];
  latestSync: string | null;
  coverage: {
    invoiceLinesInRange: number;
    paperLines: number;
    missingUnitLines: number;
    unknownCurrencyLines: number;
    unconfirmedLines: number;
    linesNotInCatalog: number;
    catalogItems: number;
    catalogConfirmedItems: number;
  };
};

/**
 * Default: 1 January four years back, to today in Israel (five calendar years for the
 * trend, plan 1.7/3.4). This is the one stated exception to the year-to-date procurement
 * default (G5); every answer and the screen state the range used.
 */
export function defaultPaperRange(today = new Date()) {
  const to = israelToday(today);
  return { from: `${Number(to.slice(0, 4)) - 4}-01-01`, to };
}

/** The range a paper answer must state: Hebrew label and which part is a default. */
export function paperRangeEvidence(requested: { from?: string; to?: string }, applied: { from: string; to: string }) {
  const note = requested.from && requested.to ? "טווח שנבחר בשאלה או במסך"
    : !requested.from && !requested.to ? "ברירת מחדל לנייר: חמש שנים קלנדריות (מ-1 בינואר לפני ארבע שנים ועד היום), לצורך מגמה רב-שנתית"
    : !requested.from ? "תאריך ההתחלה הוא ברירת מחדל לנייר (1 בינואר לפני ארבע שנים)"
    : "תאריך הסיום הוא ברירת מחדל (היום)";
  return { from: applied.from, to: applied.to, label: hebrewDateRange(applied.from, applied.to), note };
}

export type PaperCell = {
  currency: string;
  amount: number;
  lines: number;
  missingUnitLines: number;
  /** Tons only from lines whose unit is tons or kg; null when no line could be converted. */
  tons: number | null;
  /** full = every line had a ton/kg unit; partial = some did; none = none did. */
  tonsCoverage: "full" | "partial" | "none";
  pricePerTon: number | null;
  suppliers: string[];
};
export type PaperTypeSummary = {
  paperType: string;
  years: Array<{ year: number; cells: PaperCell[] }>;
  trendCurrency: string | null;
  trend: Array<{ year: number; amount: number }>;
  unconfirmedLines: number;
};

/** Rolls RPC rows up to paper type x year x currency. Currencies are never summed together. */
export function summarizePaper(rows: PaperRow[], range?: { from: string; to: string }): PaperTypeSummary[] {
  const byType = new Map<string, PaperRow[]>();
  for (const row of rows) byType.set(row.paper_type, [...(byType.get(row.paper_type) ?? []), row]);
  return [...byType.entries()]
    .map(([paperType, typeRows]) => {
      const years = [...new Set(typeRows.map((r) => r.year))].sort((a, b) => b - a).map((year) => {
        const cells = new Map<string, PaperRow[]>();
        for (const r of typeRows.filter((x) => x.year === year))
          cells.set(r.currency, [...(cells.get(r.currency) ?? []), r]);
        return {
          year,
          cells: [...cells.entries()].map(([currency, group]): PaperCell => {
            const withTons = group.filter((g) => g.tons != null);
            const tons = withTons.length ? withTons.reduce((s, g) => s + (g.tons ?? 0), 0) : null;
            const tonsAmount = withTons.reduce((s, g) => s + (g.amount ?? 0), 0);
            return {
              currency,
              amount: group.reduce((s, g) => s + (g.amount ?? 0), 0),
              lines: group.reduce((s, g) => s + g.line_count, 0),
              missingUnitLines: group.filter((g) => g.unit_missing).reduce((s, g) => s + g.line_count, 0),
              tons,
              tonsCoverage: !withTons.length ? "none" : withTons.length === group.length ? "full" : "partial",
              pricePerTon: tons && tons > 0 ? tonsAmount / tons : null,
              suppliers: [...new Set(group.map((g) => g.supplier_name ?? String(g.supplier_code ?? "")))].filter(Boolean),
            };
          }),
        };
      });
      const totals = new Map<string, number>();
      for (const r of typeRows) totals.set(r.currency, (totals.get(r.currency) ?? 0) + (r.amount ?? 0));
      const trendCurrency =
        [...totals.entries()].filter(([c]) => c !== "UNKNOWN").sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
      const first = range ? Number(range.from.slice(0, 4)) : Math.min(...typeRows.map((r) => r.year));
      const last = range ? Number(range.to.slice(0, 4)) : Math.max(...typeRows.map((r) => r.year));
      const trend = trendCurrency
        ? Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i).map((year) => ({
            year,
            amount: typeRows
              .filter((r) => r.year === year && r.currency === trendCurrency)
              .reduce((s, r) => s + (r.amount ?? 0), 0),
          }))
        : [];
      return {
        paperType,
        years,
        trendCurrency,
        trend,
        unconfirmedLines: typeRows.reduce((s, r) => s + r.unconfirmed_lines, 0),
      };
    })
    .sort((a, b) => a.paperType.localeCompare(b.paperType, "he"));
}
