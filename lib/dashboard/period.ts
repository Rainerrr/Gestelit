/**
 * The admin home dashboard's period (/admin?period=month|quarter|year|custom&from=&to=). Pure, shared by the page,
 * the API route and the tests. Israel calendar days, inclusive.
 *
 * A period that is still running is compared with the SAME number of days of the period before it ("1–10.12 מול
 * 1–10.11"), never with a whole month, so a partial month never looks like a collapse. A custom range is compared
 * with the range of the same length right before it.
 */

export type DashboardPeriod = "month" | "quarter" | "year" | "custom";
export const DASHBOARD_PERIODS: readonly DashboardPeriod[] = ["month", "quarter", "year", "custom"];
export const DASHBOARD_PERIOD_LABELS: Record<DashboardPeriod, string> = {
  month: "החודש",
  quarter: "הרבעון",
  year: "השנה",
  custom: "טווח…",
};

export type DayRange = { from: string; to: string };
export type DashboardRange = DayRange & { period: DashboardPeriod; prevFrom: string; prevTo: string };

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY = 86_400_000;

/** Israel calendar day of a moment. */
export const israelToday = (now: Date = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

const pad = (n: number) => String(n).padStart(2, "0");
const toDay = (y: number, m: number, d: number) => {
  const at = new Date(Date.UTC(y, m - 1, d));
  return `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`;
};
const parts = (day: string) => day.split("-").map(Number) as [number, number, number];
const lastDayOfMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

export const isIsoDay = (value: unknown): value is string => {
  if (typeof value !== "string" || !ISO_DAY.test(value)) return false;
  const [y, m, d] = parts(value);
  return toDay(y, m, d) === value;
};

export const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
/** Whole days from `from` to `to`, inclusive. */
export const spanDays = (range: DayRange) => Math.round((Date.parse(`${range.to}T00:00:00Z`) - Date.parse(`${range.from}T00:00:00Z`)) / DAY) + 1;

export const isDashboardPeriod = (value: unknown): value is DashboardPeriod =>
  typeof value === "string" && (DASHBOARD_PERIODS as readonly string[]).includes(value);

/** A day `months` calendar months before `day`, clipped to the end of that month (31.3 → 28.2). */
const monthsBack = (day: string, months: number) => {
  const [y, m, d] = parts(day);
  const target = new Date(Date.UTC(y, m - 1 - months, 1));
  const ty = target.getUTCFullYear();
  const tm = target.getUTCMonth() + 1;
  return toDay(ty, tm, Math.min(d, lastDayOfMonth(ty, tm)));
};

/**
 * The range of a period on `today`, and the range it is compared with.
 * - month: 1st of this month → today, vs the same days of last month (clipped to its length);
 * - quarter: 1st of this quarter → today, vs the same elapsed span of last quarter;
 * - year: 1.1 → today, vs the same dates last year;
 * - custom: from → to (to capped at today, swapped when reversed), vs the same number of days right before it.
 */
export function dashboardRange(period: DashboardPeriod, today: string, custom?: { from?: string | null; to?: string | null } | null): DashboardRange {
  const [y, m] = parts(today);
  if (period === "month") {
    const from = toDay(y, m, 1);
    return { period, from, to: today, prevFrom: monthsBack(from, 1), prevTo: monthsBack(today, 1) };
  }
  if (period === "quarter") {
    const qStartMonth = Math.floor((m - 1) / 3) * 3 + 1;
    const from = toDay(y, qStartMonth, 1);
    const prevFrom = monthsBack(from, 3);
    const prevEnd = addDays(from, -1);
    const sameSpan = addDays(prevFrom, spanDays({ from, to: today }) - 1);
    return { period, from, to: today, prevFrom, prevTo: sameSpan < prevEnd ? sameSpan : prevEnd };
  }
  if (period === "year") {
    const from = toDay(y, 1, 1);
    return { period, from, to: today, prevFrom: toDay(y - 1, 1, 1), prevTo: monthsBack(today, 12) };
  }
  let from = isIsoDay(custom?.from) ? custom.from : null;
  let to = isIsoDay(custom?.to) ? custom.to : from;
  if (!from || !to) return dashboardRange("month", today);
  if (to < from) [from, to] = [to, from];
  if (to > today) to = today;
  if (from > today) from = today;
  const days = spanDays({ from, to });
  const prevTo = addDays(from, -1);
  return { period: "custom", from, to, prevFrom: addDays(prevTo, -(days - 1)), prevTo };
}

/** Period from URL params (?period=&from=&to=), defaulting to this month. */
export function rangeFromParams(params: { get(name: string): string | null } | null | undefined, today: string): DashboardRange {
  const raw = params?.get("period") ?? null;
  const period: DashboardPeriod = isDashboardPeriod(raw) ? raw : "month";
  return dashboardRange(period, today, period === "custom" ? { from: params?.get("from"), to: params?.get("to") } : null);
}

/** The query string the page and the API share for a range ("period=custom&from=…&to=…"; empty for this month). */
export function rangeQuery(range: Pick<DashboardRange, "period" | "from" | "to">) {
  const query = new URLSearchParams();
  if (range.period !== "month") query.set("period", range.period);
  if (range.period === "custom") {
    query.set("from", range.from);
    query.set("to", range.to);
  }
  return query.toString();
}

/* ---------- Labels ---------- */

export const HEBREW_MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
/** Axis labels: short, no year ("ינו׳"). */
export const HEBREW_MONTHS_SHORT = ["ינו׳", "פבר׳", "מרץ", "אפר׳", "מאי", "יוני", "יולי", "אוג׳", "ספט׳", "אוק׳", "נוב׳", "דצמ׳"];

/** "2026-03" → "מרץ 2026" (or "מרץ" with short). */
export function monthLabel(month: string, options: { short?: boolean; year?: boolean } = {}) {
  const [y, m] = month.split("-").map(Number);
  const name = (options.short ? HEBREW_MONTHS_SHORT : HEBREW_MONTHS)[m - 1] ?? month;
  return options.year === false ? name : `${name} ${y}`;
}

const dm = (day: string) => {
  const [, m, d] = parts(day);
  return `${d}.${m}`;
};
const dmy = (day: string) => {
  const [y, m, d] = parts(day);
  return `${d}.${m}.${y}`;
};

/** A range in a line of Hebrew, isolated left-to-right so "1.12–10.12" never flips in RTL. */
export function rangeText(range: DayRange, today?: string) {
  const sameYear = range.from.slice(0, 4) === range.to.slice(0, 4) && (!today || range.to.slice(0, 4) === today.slice(0, 4));
  const text = range.from === range.to ? (sameYear ? dm(range.from) : dmy(range.from)) : sameYear ? `${dm(range.from)}–${dm(range.to)}` : `${dmy(range.from)}–${dmy(range.to)}`;
  return `⁦${text}⁩`;
}

/** The headline of the period ("דצמבר 2026", "רבעון 4 · 2026", "2026", or the custom range). */
export function periodTitle(range: DashboardRange) {
  const [y, m] = parts(range.from);
  if (range.period === "month") return `${HEBREW_MONTHS[m - 1]} ${y}`;
  if (range.period === "quarter") return `רבעון ${Math.floor((m - 1) / 3) + 1} · ${y}`;
  if (range.period === "year") return String(y);
  return rangeText(range);
}

/** "מול 1.11–10.11" for deltas. */
export const compareText = (range: DashboardRange) => {
  const prev = { from: range.prevFrom, to: range.prevTo };
  // Last year's dates carry their year ("מול 1.1.2025–10.12.2025"); this year's do not ("מול 1.11–10.11").
  if (range.period === "year") return `מול ${range.prevFrom.slice(0, 4)} (${rangeText(prev)})`;
  return `מול ${rangeText(prev, range.to)}`;
};
