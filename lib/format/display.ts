/**
 * One display-format module for the whole portal (admin UX spec §1.8).
 *
 * Re-exports the sales formatters (H15 stays the source for dates and relative time) and adds the rest.
 * Rules: he-IL grouping, "₪" after the number, exact money on reconciling screens, never "K",
 * unknown is "—" (the caller adds the "לא זמין עדיין" tooltip), dates in Asia/Jerusalem.
 */

export * from "@/lib/sales/format";
import { binaStatusLabel, count, date, daysFromToday, money, shortDate, time } from "@/lib/sales/format";

export type DisplayTone = "late" | "due" | "ok" | "neutral";
type DateInput = string | number | Date | null | undefined;

const toNumber = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
};

/** Dash for unknown values (R5). */
export const DASH = "—";
export const UNAVAILABLE = "לא זמין עדיין";
export const NOT_SYNCED = "לא מסונכרן";

/* ---------- Numbers ---------- */

const intFormat = new Intl.NumberFormat("he-IL", { maximumFractionDigits: 0 });

/** "1,248" */
export function int(value: unknown) {
  const n = toNumber(value);
  return n === null ? DASH : intFormat.format(Math.round(n));
}

const symbolFor = (currency: string) => {
  const code = (currency || "ILS").toUpperCase();
  if (code === "ILS" || code === "NIS") return "₪";
  if (code === "USD") return "$";
  if (code === "EUR") return "€";
  if (code === "GBP") return "£";
  return code;
};

const fixed = (n: number, min: number, max: number) =>
  new Intl.NumberFormat("he-IL", { minimumFractionDigits: min, maximumFractionDigits: max }).format(n);

/** "5,912.50 ₪": invoice lines and line amounts. */
export function money2(value: unknown, currency = "ILS") {
  const n = toNumber(value);
  return n === null ? DASH : `${fixed(n, 2, 2)} ${symbolFor(currency)}`;
}

/** "0.66 ₪" · "0.6425 ₪": unit prices with 2–4 decimals. */
export function unitPrice(value: unknown, currency = "ILS") {
  const n = toNumber(value);
  return n === null ? DASH : `${fixed(n, 2, 4)} ${symbolFor(currency)}`;
}

/** "213 אלף ₪" · "1.2 מיליון ₪": phone figure strips and spark end-labels only. Never "K". */
export function moneyShort(value: unknown, currency = "ILS") {
  const n = toNumber(value);
  if (n === null) return DASH;
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  const symbol = symbolFor(currency);
  if (abs >= 999_500) {
    const v = abs / 1_000_000;
    return `${sign}${v >= 9.95 ? Math.round(v) : v.toFixed(1).replace(/\.0$/, "")} מיליון ${symbol}`;
  }
  if (abs >= 1000) return `${sign}${Math.round(abs / 1000)} אלף ${symbol}`;
  return `${sign}${Math.round(abs)} ${symbol}`;
}

/** "39%" at 10% or more, "1.3%" below. Input is a percentage (39 = 39%). */
export function pct(value: unknown) {
  const n = toNumber(value);
  if (n === null) return DASH;
  const abs = Math.abs(n);
  return `${abs >= 10 || abs === 0 ? Math.round(n) : n.toFixed(1).replace(/\.0$/, "")}%`;
}

export type DeltaOptions = { kind?: "pct" | "abs"; good?: "up" | "down" };
export type DeltaResult = { text: string; tone: DisplayTone; direction: "up" | "down" | "flat" };

/** "▲ 12%" · "▼ 3". Grey unless the polarity is declared with `good`. */
export function delta(value: unknown, options: DeltaOptions = {}): DeltaResult {
  const n = toNumber(value);
  if (n === null) return { text: DASH, tone: "neutral", direction: "flat" };
  const direction = n > 0 ? "up" : n < 0 ? "down" : "flat";
  const body = options.kind === "abs" ? int(Math.abs(n)) : pct(Math.abs(n));
  const arrow = direction === "up" ? "▲" : direction === "down" ? "▼" : "";
  const tone: DisplayTone = !options.good || direction === "flat" ? "neutral" : direction === options.good ? "ok" : "late";
  return { text: arrow ? `${arrow} ${body}` : body, tone, direction };
}

/** "2,500" (the unit goes in the header); `unit` only when a column mixes units. */
export function qty(value: unknown, unit?: string | null) {
  const n = toNumber(value);
  if (n === null) return DASH;
  const body = Number.isInteger(n) ? intFormat.format(n) : fixed(n, 0, 2);
  return unit ? `${body} ${unit}` : body;
}

/** Screen duration "7:42" from minutes. Header "(ש:ד)". */
export function hm(minutes: unknown) {
  const n = toNumber(minutes);
  if (n === null) return DASH;
  const sign = n < 0 ? "-" : "";
  const total = Math.round(Math.abs(n));
  return `${sign}${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** "7.70" decimal hours from minutes: Excel / payroll only. */
export function hoursDecimal(minutes: unknown) {
  const n = toNumber(minutes);
  return n === null ? DASH : (n / 60).toFixed(2);
}

/* ---------- Dates ---------- */

const WEEKDAY_LETTERS = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש׳"];

const israelWeekday = (value: DateInput) => {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  }
  const at = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(at.getTime())) return null;
  const name = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Jerusalem", weekday: "short" }).format(at);
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(name);
};

/** "ד׳ 9.12" */
export function weekdayDate(value: DateInput) {
  const day = israelWeekday(value);
  if (day === null || day < 0) return DASH;
  return `${WEEKDAY_LETTERS[day]} ${shortDate(value)}`;
}

export type DueResult = { text: string; tone: DisplayTone; days: number | null };

/** One due cell: "באיחור 5 ימ׳" (late) · "היום" (due) · "ה׳ 11.12". Sort by the raw date. */
export function due(value: DateInput, now: Date = new Date()): DueResult {
  const days = daysFromToday(value, now);
  if (days === null) return { text: DASH, tone: "neutral", days: null };
  if (days < 0) return { text: `באיחור ${-days} ימ׳`, tone: "late", days };
  if (days === 0) return { text: "היום", tone: "due", days };
  // One format per column: "ה׳ 11.12" in the current year; the year only when it differs ("ה׳ 4.1.2027").
  const year = date(value).split(".")[2];
  const thisYear = date(now).split(".")[2];
  if (year && year !== thisYear) return { text: `${weekdayDate(value).split(" ")[0]} ${date(value)}`, tone: "neutral", days };
  return { text: weekdayDate(value), tone: "neutral", days };
}

/** IDs without grouping ("91018"). Render inside <bdi dir="ltr">, never mono. */
export function id(value: unknown) {
  if (value === null || value === undefined || value === "") return DASH;
  const n = toNumber(value);
  return n === null ? String(value) : String(Math.trunc(n));
}

/**
 * A count with its noun, singular for 1: countNoun(1, "שורה אחת", "שורות") → "שורה אחת";
 * countNoun(12, "שורה אחת", "שורות") → "12 שורות". Never "1 שורות".
 */
export function countNoun(value: number, one: string, many: string) {
  return value === 1 ? one : `${int(value)} ${many}`;
}

/** BINA status without the numeric prefix: "17 . נשלח" → "נשלח". */
export const binaStatus = binaStatusLabel;

export type FreshnessResult = { text: string; tone: DisplayTone; minutes: number | null };

/** "עודכן לפני 12 ד׳ (20:52)". Amber after 2h, red after 6h. */
export function freshness(value: DateInput, now: Date = new Date()): FreshnessResult {
  if (value === null || value === undefined || value === "") return { text: NOT_SYNCED, tone: "late", minutes: null };
  const at = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(at.getTime())) return { text: NOT_SYNCED, tone: "late", minutes: null };
  const minutes = Math.max(0, Math.round((now.getTime() - at.getTime()) / 60_000));
  const clock = time(at);
  const ago = minutes < 1
    ? "עכשיו"
    : minutes < 60
      ? `לפני ${minutes} ד׳`
      : minutes < 48 * 60
        ? `לפני ${Math.floor(minutes / 60)} שע׳`
        : `לפני ${Math.floor(minutes / 1440)} ימים`;
  const text = minutes < 1 ? `עודכן עכשיו (${clock})` : minutes < 24 * 60 ? `עודכן ${ago} (${clock})` : `עודכן ${ago} (${date(at)})`;
  const tone: DisplayTone = minutes >= 360 ? "late" : minutes >= 120 ? "due" : "neutral";
  return { text, tone, minutes };
}

const CURRENCY_LABELS: Record<string, string> = { ILS: "ש״ח", NIS: "ש״ח", USD: "דולר", EUR: "אירו", GBP: "ליש״ט" };

/** Hebrew currency name for a code column ("ILS" → "ש״ח", "USD" → "דולר"). Never a raw English code on screen. */
export function currencyLabel(value: unknown) {
  if (value === null || value === undefined || value === "") return DASH;
  const code = String(value).trim().toUpperCase();
  return CURRENCY_LABELS[code] ?? String(value);
}

/** Is this a known ISO currency code (so a row's own currency can format its money cells)? */
export function isCurrencyCode(value: unknown): value is string {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(CURRENCY_LABELS, value.trim().toUpperCase());
}

/** Badge counts: "9+" above nine. Render inside <bdi>. */
export function badgeCount(value: unknown) {
  const n = toNumber(value);
  if (n === null || n <= 0) return "";
  return n > 9 ? "9+" : String(Math.trunc(n));
}

/** Tone → text class, for callers that render a DueResult / DeltaResult. */
export const toneTextClass: Record<DisplayTone, string> = {
  late: "text-late",
  due: "text-due",
  ok: "text-ok",
  neutral: "",
};

/** Exact money for aggregates (alias that reads well next to money2). */
export const moneyExact = money;
/** he-IL grouped count (alias of the sales `count`). */
export const countText = count;
