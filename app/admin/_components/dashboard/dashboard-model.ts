/**
 * תמונת מצב (/admin): pure derivations from the one dashboard payload (lib/dashboard/types.ts) to what each
 * widget draws, links to and exports. Unit-tested (tests/unit/admin-dashboard.test.ts), so the numbers a tile
 * shows, the list it opens and the Excel it writes come from the same rows.
 */

import { AGING_LABELS, type AdminDashboard, type AgingKey, type MonthPoint, type RankRow } from "@/lib/dashboard/types";
import { monthLabel, rangeText, type DashboardRange } from "@/lib/dashboard/period";
import type { TrendPoint } from "@/components/kit/chart/trend-chart";
import type { XlsxSheet } from "@/lib/export/xlsx";

/* ---------- Links (every figure opens the list behind it) ---------- */

const rangeParams = (range: Pick<DashboardRange, "from" | "to">) => `period=custom&from=${range.from}&to=${range.to}`;

export const links = {
  revenue: (range: DashboardRange) => `/sales/team?${rangeParams(range)}`,
  orders: "/admin/weekly",
  debtOverdue: "/purchasing/finance?status=overdue",
  debtWeek: "/purchasing/finance?status=week",
  debt: "/purchasing/finance",
  debtBucket: (key: AgingKey) => `/purchasing/finance?aging=${encodeURIComponent(key)}`,
  purchasing: (range: DashboardRange) => `/purchasing?${rangeParams(range)}&group=supplier`,
  supplier: (range: DashboardRange, code: number) => `/purchasing?${rangeParams(range)}&supplier=${code}`,
  customer: (code: number) => `/sales/clients/${encodeURIComponent(`bina:${code}`)}`,
  sales: (range: DashboardRange) => `/sales/activity?scope=team&${rangeParams(range)}`,
  rep: (range: DashboardRange, id: string) => `/sales/activity?scope=team&${rangeParams(range)}&logger=${encodeURIComponent(id)}`,
  jobs: "/admin/jobs",
  today: "/admin/today",
} as const;

/* ---------- Trend: the last 12 months vs the same months a year earlier ---------- */

export function trendPoints(months: MonthPoint[], today: string): TrendPoint[] {
  const currentMonth = today.slice(0, 7);
  const last = months.slice(-12);
  const offset = months.length - last.length;
  return last.map((point, index) => {
    const prior = months[offset + index - 12];
    return {
      key: point.month,
      label: monthLabel(point.month, { short: true, year: false }),
      title: monthLabel(point.month),
      value: point.value,
      compare: prior ? prior.value : null,
      compareTitle: prior ? monthLabel(prior.month) : undefined,
      partial: point.month === currentMonth,
    };
  });
}

/**
 * The last 12 COMPLETE months against the 12 before them ("12 החודשים האחרונים"): the running month is left out
 * on both sides so a partial month never drags the comparison. null when there are not 24 complete months.
 */
export function rollingYear(months: MonthPoint[], today: string) {
  const complete = months.filter((point) => point.month < today.slice(0, 7));
  if (complete.length < 24) return null;
  const last = complete.slice(-12);
  const before = complete.slice(-24, -12);
  const sum = (rows: MonthPoint[]) => rows.reduce((total, row) => total + row.value, 0);
  return { current: sum(last), previous: sum(before), from: last[0].month, to: last[last.length - 1].month };
}

/* ---------- Needs attention today ---------- */

export type AttentionItem = { key: "lateJobs" | "malfunctions" | "dueToday" | "followUps" | "toRelease" | "debtWeek"; count: number; text: string; href: string; tone: "late" | "due" | "neutral"; detail?: string };

/** Non-zero items only, most urgent first, at most 6. */
export function attentionItems(data: Pick<AdminDashboard, "attention" | "sales" | "debt">, money: (value: number) => string): AttentionItem[] {
  const { attention, sales, debt } = data;
  const items: AttentionItem[] = [
    { key: "lateJobs", count: attention.lateJobs, text: attention.lateJobs === 1 ? "עבודה באיחור ברצפת הייצור" : "עבודות באיחור ברצפת הייצור", href: "/admin/jobs?f=late", tone: "late" },
    { key: "malfunctions", count: attention.openMalfunctions, text: attention.openMalfunctions === 1 ? "תקלה פתוחה ברצפת הייצור" : "תקלות פתוחות ברצפת הייצור", href: "/admin/reports?type=malfunction&status=open", tone: "late" },
    { key: "dueToday", count: attention.dueTodayJobs, text: attention.dueTodayJobs === 1 ? "עבודה לאספקה היום" : "עבודות לאספקה היום", href: "/admin/jobs?f=today", tone: "due" },
    { key: "followUps", count: sales.overdueFollowUps, text: "פולואפים באיחור במכירות", href: "/sales/activity?scope=team&due=late", tone: "due" },
    { key: "toRelease", count: attention.toRelease, text: attention.toRelease === 1 ? "פק״ע מ-BINA ממתינה לשחרור" : "פק״עות מ-BINA ממתינות לשחרור", href: "/admin/release", tone: "neutral" },
    { key: "debtWeek", count: debt.weekDocs, text: debt.weekDocs === 1 ? "חשבונית לקוח לפירעון תוך 7 ימים" : "חשבוניות לקוח לפירעון תוך 7 ימים", href: links.debtWeek, tone: "neutral", detail: debt.week > 0 ? money(debt.week) : undefined },
  ];
  const rank = { late: 0, due: 1, neutral: 2 } as const;
  return items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => item.count > 0)
    .sort((a, b) => rank[a.item.tone] - rank[b.item.tone] || a.index - b.index)
    .slice(0, 6)
    .map(({ item }) => item);
}

/* ---------- Shares ---------- */

/** Share of each row in the total (0–100), for "12%" beside a ranking. */
export const shareOf = (row: Pick<RankRow, "amount">, total: number) => (total > 0 ? (row.amount / total) * 100 : 0);

export const agingRows = (debt: AdminDashboard["debt"]) =>
  debt.buckets.map((bucket) => ({ ...bucket, label: AGING_LABELS[bucket.key] }));

/* ---------- Excel (lib/export/xlsx.ts contract) ---------- */

const monthSheetRows = (months: MonthPoint[]) => months.map((point) => ({ month: monthLabel(point.month), value: point.value, count: point.count ?? null }));

export function revenueSheets(data: AdminDashboard): XlsxSheet[] {
  return [
    {
      name: "הכנסות לפי חודש",
      columns: [
        { key: "month", label: "חודש", type: "text" },
        { key: "value", label: "הכנסות לפני מע״מ (₪)", type: "money", sum: true },
        { key: "count", label: "חשבוניות", type: "integer", sum: true },
      ],
      rows: monthSheetRows(data.revenue.months),
    },
    {
      name: "לקוחות מובילים",
      columns: [
        { key: "name", label: "לקוח", type: "text" },
        { key: "code", label: "קוד לקוח", type: "id" },
        { key: "amount", label: "הכנסות לפני מע״מ (₪)", type: "money", sum: true },
        { key: "count", label: "חשבוניות", type: "integer", sum: true },
        { key: "share", label: "חלק מהתקופה", type: "percent" },
      ],
      rows: data.revenue.top.map((row) => ({ name: row.name, code: row.code, amount: row.amount, count: row.count, share: shareOf(row, data.revenue.current) / 100 })),
    },
  ];
}

export function ordersSheets(data: AdminDashboard): XlsxSheet[] {
  return [
    {
      name: "הזמנות פתוחות לפי שלב",
      columns: [
        { key: "label", label: "שלב ב-BINA", type: "text" },
        { key: "open", label: "פתוחות", type: "integer", sum: true },
        { key: "late", label: "באיחור", type: "integer", sum: true },
        { key: "dueWeek", label: "לאספקה תוך 7 ימים", type: "integer", sum: true },
        { key: "quantity", label: "כמות", type: "integer", sum: true },
      ],
      rows: data.orders.stages.map((row) => ({ ...row })),
    },
    {
      name: "הזמנות שנכנסו לפי חודש",
      columns: [
        { key: "month", label: "חודש", type: "text" },
        { key: "value", label: "הזמנות שנכנסו", type: "integer", sum: true },
      ],
      rows: monthSheetRows(data.orders.months).map(({ month, value }) => ({ month, value })),
    },
  ];
}

export function debtSheets(data: AdminDashboard): XlsxSheet[] {
  return [
    {
      name: "גיול חוב לקוחות",
      columns: [
        { key: "label", label: "ימים מאז מועד הפירעון", type: "text" },
        { key: "amount", label: "סכום פתוח (₪, כולל מע״מ)", type: "money", sum: true },
        { key: "docs", label: "מסמכים", type: "integer", sum: true },
      ],
      rows: agingRows(data.debt).map((row) => ({ label: row.label, amount: row.amount, docs: row.docs })),
    },
    {
      name: "לקוחות באיחור",
      columns: [
        { key: "name", label: "לקוח", type: "text" },
        { key: "code", label: "קוד לקוח", type: "id" },
        { key: "amount", label: "באיחור (₪)", type: "money", sum: true },
        { key: "count", label: "מסמכים", type: "integer", sum: true },
        { key: "maxDays", label: "ימי איחור מרביים", type: "integer" },
      ],
      rows: data.debt.topOverdue.map((row) => ({ ...row })),
    },
  ];
}

export function purchasingSheets(data: AdminDashboard): XlsxSheet[] {
  return [
    {
      name: "רכש לפי חודש",
      columns: [
        { key: "month", label: "חודש", type: "text" },
        { key: "value", label: "רכש בש״ח (₪)", type: "money", sum: true },
      ],
      rows: monthSheetRows(data.purchasing.months).map(({ month, value }) => ({ month, value })),
    },
    {
      name: "ספקים מובילים",
      columns: [
        { key: "name", label: "ספק", type: "text" },
        { key: "code", label: "קוד ספק", type: "id" },
        { key: "amount", label: "רכש (₪)", type: "money", sum: true },
        { key: "invoices", label: "חשבוניות", type: "integer", sum: true },
        { key: "count", label: "שורות", type: "integer", sum: true },
        { key: "share", label: "חלק מהתקופה", type: "percent" },
      ],
      rows: data.purchasing.top.map((row) => ({ name: row.name, code: row.code, amount: row.amount, invoices: row.invoices ?? null, count: row.count, share: shareOf(row, data.purchasing.current) / 100 })),
    },
  ];
}

export function salesSheets(data: AdminDashboard): XlsxSheet[] {
  return [
    {
      name: "פעילות לפי נציג",
      columns: [
        { key: "name", label: "נציג", type: "text" },
        { key: "activities", label: "דיווחי פעילות", type: "integer", sum: true },
        { key: "meetings", label: "פגישות", type: "integer", sum: true },
        { key: "calls", label: "שיחות", type: "integer", sum: true },
        { key: "won", label: "נסגרו", type: "integer", sum: true },
        { key: "overdue", label: "פולואפים באיחור (היום)", type: "integer", sum: true },
      ],
      rows: data.sales.reps.map((row) => ({ ...row })),
    },
  ];
}

export function summarySheet(data: AdminDashboard): XlsxSheet {
  const { range } = data;
  return {
    name: "סיכום",
    columns: [
      { key: "measure", label: "מדד", type: "text" },
      { key: "current", label: `תקופה ${plain(rangeText(range, "0000"))}`, type: "decimal" },
      { key: "previous", label: `השוואה ${plain(rangeText({ from: range.prevFrom, to: range.prevTo }, "0000"))}`, type: "decimal" },
    ],
    rows: [
      { measure: "הכנסות לפני מע״מ (₪)", current: data.revenue.current, previous: data.revenue.previous },
      { measure: "חשבוניות לקוח", current: data.revenue.invoices, previous: data.revenue.prevInvoices },
      { measure: "הזמנות שנכנסו", current: data.orders.received, previous: data.orders.prevReceived },
      { measure: "רכש בש״ח (₪)", current: data.purchasing.current, previous: data.purchasing.previous },
      { measure: "דיווחי פעילות מכירות", current: data.sales.current, previous: data.sales.previous },
      { measure: "חוב לקוחות פתוח, הערכה (₪, היום)", current: data.debt.total, previous: null },
      { measure: "מזה באיחור (₪, היום)", current: data.debt.overdue, previous: null },
      { measure: "הזמנות פתוחות (היום)", current: data.orders.open, previous: null },
    ],
    totals: false,
  };
}

/** Without the bidi isolates (Excel cells are plain text). */
const plain = (text: string) => text.replace(/[\u2066\u2069]/g, "");

export const allSheets = (data: AdminDashboard): XlsxSheet[] => [
  summarySheet(data),
  ...revenueSheets(data),
  ...ordersSheets(data),
  ...debtSheets(data),
  ...purchasingSheets(data),
  ...salesSheets(data),
];

export const exportDetails = (data: AdminDashboard, title: string) => ({
  title,
  range: rangeText(data.range).replace(/[⁦⁩]/g, ""),
  source: "BINA (חשבוניות לקוח, פק״עות, חשבוניות ספק) · Gestelit (יומן מכירות, עבודות)",
  generatedAt: data.asOf,
  caveats: [
    "הכנסות: חשבוניות לקוח ב-BINA לפי תאריך החשבונית, לפני מע״מ, בש״ח בלבד.",
    "חוב לקוחות הוא הערכה: חשבונית שלא סומנה \"שולם\" ב-BINA נחשבת פתוחה במלואה; הקבלות נרשמות בחשבשבת.",
    "רכש: שורות חשבוניות ספק ב-BINA בש״ח, לפני מע״מ. שורות במטבע אחר אינן בסכום.",
    `השוואה: ${rangeText({ from: data.range.prevFrom, to: data.range.prevTo }).replace(/[⁦⁩]/g, "")} (אותו מספר ימים בתקופה הקודמת).`,
  ],
});
