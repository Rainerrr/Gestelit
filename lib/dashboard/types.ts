/**
 * The admin home dashboard payload (GET /api/admin/dashboard/summary → fetchAdminDashboard). One object, built
 * from ONE database call (public.get_admin_dashboard). `normalizeDashboard` turns the RPC's jsonb into these
 * typed, finite numbers, so a missing or odd field reads as 0 / [] instead of NaN on screen.
 */

import type { DashboardRange } from "./period";

export type MonthPoint = { month: string; value: number; count?: number };
export type RankRow = { code: number | null; name: string; amount: number; count: number; invoices?: number; maxDays?: number };
export type AgingKey = "current" | "1-30" | "31-60" | "61-90" | "90+";
export const AGING_ORDER: readonly AgingKey[] = ["current", "1-30", "31-60", "61-90", "90+"];
export const AGING_LABELS: Record<AgingKey, string> = { current: "שוטף", "1-30": "1–30 ימים", "31-60": "31–60", "61-90": "61–90", "90+": "90+" };

export type StageRow = { code: string | null; label: string; open: number; late: number; dueWeek: number; quantity: number };
export type RepRow = { id: string | null; name: string; activities: number; meetings: number; calls: number; won: number; overdue: number };

export type AdminDashboard = {
  asOf: string;
  today: string;
  range: DashboardRange;
  revenue: {
    current: number;
    previous: number;
    invoices: number;
    prevInvoices: number;
    otherCurrency: number;
    customers: number;
    /** 25 months ending with the month of `range.to`, oldest first. */
    months: MonthPoint[];
    top: RankRow[];
    firstAt: string | null;
  };
  orders: {
    received: number;
    prevReceived: number;
    months: MonthPoint[];
    open: number;
    late: number;
    dueWeek: number;
    stages: StageRow[];
    firstAt: string | null;
  };
  debt: {
    total: number;
    docs: number;
    customers: number;
    overdue: number;
    overdueDocs: number;
    overdueCustomers: number;
    week: number;
    weekDocs: number;
    undated: number;
    undatedDocs: number;
    badDates: number;
    buckets: Array<{ key: AgingKey; amount: number; docs: number }>;
    topOverdue: RankRow[];
  };
  purchasing: {
    current: number;
    previous: number;
    lines: number;
    invoices: number;
    suppliers: number;
    otherCurrency: number;
    months: MonthPoint[];
    top: RankRow[];
    firstAt: string | null;
  };
  sales: {
    current: number;
    previous: number;
    meetings: number;
    won: number;
    overdueFollowUps: number;
    months: MonthPoint[];
    reps: RepRow[];
    firstAt: string | null;
  };
  attention: { openJobs: number; lateJobs: number; dueTodayJobs: number; toRelease: number; openMalfunctions: number };
};

type Raw = Record<string, unknown>;
const obj = (value: unknown): Raw => (value && typeof value === "object" && !Array.isArray(value) ? (value as Raw) : {});
const arr = (value: unknown): Raw[] => (Array.isArray(value) ? value.map(obj) : []);
export const num = (value: unknown) => {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  return Number.isFinite(n) ? n : 0;
};
const str = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);
const code = (value: unknown) => (value === null || value === undefined || value === "" ? null : Number.isFinite(Number(value)) ? Number(value) : null);

/** Accepts the RPC's { m, v, n } and an already normalized { month, value, count } (idempotent). */
const months = (value: unknown): MonthPoint[] =>
  arr(value)
    .map((row) => {
      const count = row.n ?? row.count;
      return { month: String(row.m ?? row.month ?? ""), value: num(row.v ?? row.value), ...(count !== undefined ? { count: num(count) } : {}) };
    })
    .filter((row) => /^\d{4}-\d{2}$/.test(row.month));

const ranks = (value: unknown): RankRow[] =>
  arr(value).map((row) => ({
    code: code(row.code),
    name: str(row.name) ?? "—",
    amount: num(row.amount),
    count: num(row.count),
    ...(row.invoices !== undefined ? { invoices: num(row.invoices) } : {}),
    ...(row.maxDays !== undefined ? { maxDays: num(row.maxDays) } : {}),
  }));

export function normalizeDashboard(raw: unknown, range: DashboardRange): AdminDashboard {
  const root = obj(raw);
  const revenue = obj(root.revenue);
  const orders = obj(root.orders);
  const debt = obj(root.debt);
  const purchasing = obj(root.purchasing);
  const sales = obj(root.sales);
  const attention = obj(root.attention);
  const bucketMap = new Map(arr(debt.buckets).map((row) => [String(row.key), row]));
  return {
    asOf: str(root.asOf) ?? new Date().toISOString(),
    today: str(root.today) ?? range.to,
    range,
    revenue: {
      current: num(revenue.current),
      previous: num(revenue.previous),
      invoices: num(revenue.invoices),
      prevInvoices: num(revenue.prevInvoices),
      otherCurrency: num(revenue.otherCurrency),
      customers: num(revenue.customers),
      months: months(revenue.months),
      top: ranks(revenue.top),
      firstAt: str(revenue.firstAt),
    },
    orders: {
      received: num(orders.received),
      prevReceived: num(orders.prevReceived),
      months: months(orders.months),
      open: num(orders.open),
      late: num(orders.late),
      dueWeek: num(orders.dueWeek),
      stages: arr(orders.stages).map((row) => ({
        code: str(row.code),
        label: stageLabel(str(row.label), str(row.code)),
        open: num(row.open),
        late: num(row.late),
        dueWeek: num(row.dueWeek),
        quantity: num(row.quantity),
      })),
      firstAt: str(orders.firstAt),
    },
    debt: {
      total: num(debt.total),
      docs: num(debt.docs),
      customers: num(debt.customers),
      overdue: num(debt.overdue),
      overdueDocs: num(debt.overdueDocs),
      overdueCustomers: num(debt.overdueCustomers),
      week: num(debt.week),
      weekDocs: num(debt.weekDocs),
      undated: num(debt.undated),
      undatedDocs: num(debt.undatedDocs),
      badDates: num(debt.badDates),
      buckets: AGING_ORDER.map((key) => ({ key, amount: num(bucketMap.get(key)?.amount), docs: num(bucketMap.get(key)?.docs) })),
      topOverdue: ranks(debt.topOverdue),
    },
    purchasing: {
      current: num(purchasing.current),
      previous: num(purchasing.previous),
      lines: num(purchasing.lines),
      invoices: num(purchasing.invoices),
      suppliers: num(purchasing.suppliers),
      otherCurrency: num(purchasing.otherCurrency),
      months: months(purchasing.months),
      top: ranks(purchasing.top),
      firstAt: str(purchasing.firstAt),
    },
    sales: {
      current: num(sales.current),
      previous: num(sales.previous),
      meetings: num(sales.meetings),
      won: num(sales.won),
      overdueFollowUps: num(sales.overdueFollowUps),
      months: months(sales.months),
      reps: arr(sales.reps).map((row) => ({
        id: str(row.id),
        name: str(row.name) ?? "ללא נציג",
        activities: num(row.activities),
        meetings: num(row.meetings),
        calls: num(row.calls),
        won: num(row.won),
        overdue: num(row.overdue),
      })),
      firstAt: str(sales.firstAt),
    },
    attention: {
      openJobs: num(attention.openJobs),
      lateJobs: num(attention.lateJobs),
      dueTodayJobs: num(attention.dueTodayJobs),
      toRelease: num(attention.toRelease),
      openMalfunctions: num(attention.openMalfunctions),
    },
  };
}

/** BINA status without its numeric prefix ("8 . בדפוס" → "בדפוס"). */
export function stageLabel(text: string | null, statusCode: string | null) {
  const clean = (text ?? "").replace(/^\s*\d+\s*[.\-:]\s*/, "").trim();
  return clean || (statusCode ? `סטטוס ${statusCode}` : "ללא סטטוס");
}

/**
 * A monthly series as spark values: months before the source's first record are gaps (null), not zeros, so a
 * source that started last month does not draw a year of "0".
 */
export function seriesValues(points: MonthPoint[], firstAt: string | null, take = 12): Array<number | null> {
  const firstMonth = firstAt ? firstAt.slice(0, 7) : null;
  return points.slice(-take).map((point) => (firstMonth && point.month < firstMonth ? null : point.value));
}

/**
 * The months a KPI spark draws: the last `take` COMPLETE months (the running month is left out: ten days of
 * December would read as a collapse next to a whole November). Gaps before the source's first record.
 */
export function completeMonths(points: MonthPoint[], today: string, firstAt: string | null, take = 12) {
  const complete = points.filter((point) => point.month < today.slice(0, 7)).slice(-take);
  return { months: complete, values: seriesValues(complete, firstAt, take) };
}

/** Percent change, or null when there is no base (then only the absolute change is honest). */
export const pctChange = (current: number, previous: number) => (previous > 0 ? ((current - previous) / previous) * 100 : null);
