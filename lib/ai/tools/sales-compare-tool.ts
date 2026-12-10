import type { AiToolExtension } from "@/lib/ai/tools/registry";
import type { AiToolResult } from "@/lib/ai/tools/bina-tools";
import { createServiceSupabase } from "@/lib/supabase/client";
import { israelDate } from "@/lib/manufacturing/overview";
import { date as displayDate } from "@/lib/format/display";

/**
 * get_sales_period_comparison (admin spec §4.4 היום chip "מכירות החודש מול חודש שעבר", A3/A8): BINA customer
 * invoices summed for two periods, one row per period, so the answer is a 2-row table with Excel instead of prose.
 * Read-only, admin only (sales invoices are not in the purchasing tool set). BINA customer invoices carry no
 * currency column: they are shekel invoices, so the rows say ILS and the model never adds a currency caveat.
 */
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const PAGE = 1000;
const MAX_ROWS = 20000;

const addDays = (day: string, days: number) => {
  const at = new Date(`${day}T12:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};
const lastDayOfMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const pad = (value: number) => String(value).padStart(2, "0");

/** The same days one month (or one year) earlier, clamped to the shorter month ("31.3" → "28.2"). */
export function shiftPeriod(from: string, to: string, compare: "previous_period" | "previous_year") {
  const shift = (day: string) => {
    const [y, m, d] = day.split("-").map(Number);
    if (compare === "previous_year") return `${y - 1}-${pad(m)}-${pad(Math.min(d, lastDayOfMonth(y - 1, m)))}`;
    const year = m === 1 ? y - 1 : y;
    const month = m === 1 ? 12 : m - 1;
    return `${year}-${pad(month)}-${pad(Math.min(d, lastDayOfMonth(year, month)))}`;
  };
  return { from: shift(from), to: shift(to) };
}

/** Default: from the 1st of the current month to today, against the same days of the previous month. */
export function salesComparisonPeriods(args: Record<string, unknown>, now: Date = new Date()) {
  const today = israelDate(now);
  const from = typeof args.from === "string" && ISO_DAY.test(args.from) ? args.from : `${today.slice(0, 8)}01`;
  const to = typeof args.to === "string" && ISO_DAY.test(args.to) ? args.to : today;
  if (from > to) throw new Error("AI_SALES_PERIOD_INVALID");
  const compare = args.compare === "previous_year" ? "previous_year" : "previous_period";
  const previous = typeof args.compare_from === "string" && ISO_DAY.test(args.compare_from) && typeof args.compare_to === "string" && ISO_DAY.test(args.compare_to) && args.compare_from <= args.compare_to
    ? { from: args.compare_from, to: args.compare_to }
    : shiftPeriod(from, to, compare);
  return { current: { from, to }, previous, compare };
}

const label = (period: { from: string; to: string }) => `${displayDate(period.from)}–${displayDate(period.to)}`;

type Totals = { invoice_count: number; subtotal: number | null; total_amount: number | null; complete: boolean };

async function sumInvoices(period: { from: string; to: string }, signal?: AbortSignal): Promise<Totals> {
  const supabase = createServiceSupabase();
  const totals: Totals = { invoice_count: 0, subtotal: null, total_amount: null, complete: true };
  for (let offset = 0; offset < MAX_ROWS; offset += PAGE) {
    let query = supabase
      .from("mart_bina_sales_status")
      .select("bina_id,subtotal,total_amount")
      // invoice_at is a timestamp: whole Israel days (UTC+2 in winter, +3 in summer; a day edge is the only risk).
      .gte("invoice_at", `${period.from}T00:00:00+02:00`)
      .lt("invoice_at", `${addDays(period.to, 1)}T00:00:00+02:00`)
      .order("bina_id", { ascending: true })
      .range(offset, offset + PAGE - 1);
    if (signal) query = query.abortSignal(signal);
    const { data, error } = await query;
    if (error) throw new Error("AI_SALES_COMPARISON_UNAVAILABLE");
    const rows = (data ?? []) as Array<{ subtotal: number | string | null; total_amount: number | string | null }>;
    for (const row of rows) {
      totals.invoice_count += 1;
      if (row.subtotal !== null && row.subtotal !== undefined && Number.isFinite(Number(row.subtotal))) totals.subtotal = (totals.subtotal ?? 0) + Number(row.subtotal);
      if (row.total_amount !== null && row.total_amount !== undefined && Number.isFinite(Number(row.total_amount))) totals.total_amount = (totals.total_amount ?? 0) + Number(row.total_amount);
    }
    if (rows.length < PAGE) return totals;
  }
  return { ...totals, complete: false };
}

const round2 = (value: number | null) => (value === null ? null : Math.round(value * 100) / 100);
const money = (value: number | null) => (value === null ? "—" : `${new Intl.NumberFormat("he-IL", { maximumFractionDigits: 0 }).format(value)} ₪`);

export function comparisonRows(periods: ReturnType<typeof salesComparisonPeriods>, current: Totals, previous: Totals) {
  const change = current.total_amount !== null && previous.total_amount ? (current.total_amount - previous.total_amount) / previous.total_amount : null;
  const changePct = change === null ? null : Math.round(change * 1000) / 1000;
  const rows = [
    { period: label(periods.current), period_from: periods.current.from, period_to: periods.current.to, invoice_count: current.invoice_count, subtotal: round2(current.subtotal), total_amount: round2(current.total_amount), currency: "ILS", change_pct: changePct },
    { period: label(periods.previous), period_from: periods.previous.from, period_to: periods.previous.to, invoice_count: previous.invoice_count, subtotal: round2(previous.subtotal), total_amount: round2(previous.total_amount), currency: "ILS", change_pct: null },
  ];
  const pct = changePct === null ? "" : ` (${changePct > 0 ? "+" : "−"}${Math.abs(Math.round(changePct * 100))}%)`;
  const headline = `מכירות ${label(periods.current)}: ${money(rows[0].total_amount)} מול ${money(rows[1].total_amount)}${pct}`;
  return { rows, changePct, headline };
}

export async function runSalesPeriodComparison(args: Record<string, unknown>, context?: { signal?: AbortSignal; now?: Date }): Promise<AiToolResult> {
  const name = "get_sales_period_comparison";
  let periods;
  try {
    periods = salesComparisonPeriods(args, context?.now);
  } catch {
    return { name, data: { error: "AI_SALES_PERIOD_INVALID", hint: "from must not be after to; dates are YYYY-MM-DD." }, rowCount: 0, sources: [] };
  }
  const [current, previous] = await Promise.all([sumInvoices(periods.current, context?.signal), sumInvoices(periods.previous, context?.signal)]);
  const { rows, changePct, headline } = comparisonRows(periods, current, previous);
  return {
    name,
    data: {
      rows,
      compare: periods.compare,
      changePct,
      currency: "ILS",
      headlineSuggestion: headline,
      truncated: !current.complete || !previous.complete,
      meaning: "BINA customer invoices by invoice date (amounts in ILS, total_amount includes VAT, subtotal before VAT). change_pct = current total vs the previous period.",
    },
    rowCount: rows.length,
    sources: ["mart_bina_sales_status"],
    freshness: null,
  };
}

export const salesPeriodComparisonTool: AiToolExtension = {
  definition: {
    type: "function",
    name: "get_sales_period_comparison",
    description: [
      "Sales (BINA customer invoices) for a period compared with the previous period, one row per period, shown to the user as a table with Excel.",
      "Default: from the 1st of this month to today, against the same days of the previous month (מכירות החודש מול חודש שעבר).",
      "compare = previous_period (default, same days a month earlier) or previous_year (same days a year earlier); compare_from/compare_to override the second period.",
      "Amounts are in shekels (₪): write them with ₪ and never mention currency otherwise. headlineSuggestion is a ready headline.",
    ].join(" "),
    parameters: {
      type: "object",
      properties: {
        from: { type: "string", description: "YYYY-MM-DD" },
        to: { type: "string", description: "YYYY-MM-DD" },
        compare: { type: "string", enum: ["previous_period", "previous_year"] },
        compare_from: { type: "string", description: "YYYY-MM-DD" },
        compare_to: { type: "string", description: "YYYY-MM-DD" },
      },
      additionalProperties: false,
    },
  },
  run: (args, context) => runSalesPeriodComparison(args, { signal: context?.signal }),
};
