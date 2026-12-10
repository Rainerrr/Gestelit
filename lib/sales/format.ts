import { eventTypeLabel } from "@/lib/sales/labels";

/**
 * One formatting module for the sales UI (spec H15). Dates and times are shown in Israel time.
 * Dates "9.12.2026"; relative under 7 days; 24h; money "12,400 ₪"; job numbers without separators.
 */

const TZ = "Asia/Jerusalem";
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

type DateInput = string | number | Date | null | undefined;

type Parts = { y: number; m: number; d: number; hh: string; mm: string; dateOnly: boolean };

const partsFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: TZ, year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

function parts(value: DateInput): Parts | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "string" && DATE_ONLY.test(value)) {
    const [y, m, d] = value.split("-").map(Number);
    return { y, m, d, hh: "00", mm: "00", dateOnly: true };
  }
  const at = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(at.getTime())) return null;
  const all = partsFormatter.formatToParts(at);
  const get = (type: string) => all.find((p) => p.type === type)?.value ?? "0";
  return { y: Number(get("year")), m: Number(get("month")), d: Number(get("day")), hh: get("hour"), mm: get("minute"), dateOnly: false };
}

/** Israel calendar day number (days since epoch) for comparisons. */
const dayNumber = (p: Pick<Parts, "y" | "m" | "d">) => Math.round(Date.UTC(p.y, p.m - 1, p.d) / 86_400_000);
const todayParts = (now: Date = new Date()) => parts(now) as Parts;

/** "9.12.2026" */
export function date(value: DateInput) {
  const p = parts(value);
  return p ? `${p.d}.${p.m}.${p.y}` : "—";
}

/** "9.12" */
export function shortDate(value: DateInput) {
  const p = parts(value);
  return p ? `${p.d}.${p.m}` : "—";
}

/** "10:42" */
export function time(value: DateInput) {
  const p = parts(value);
  return p && !p.dateOnly ? `${p.hh}:${p.mm}` : "";
}

/** "9.12.2026 10:42" (date-only values have no time). */
export function dateTime(value: DateInput) {
  const p = parts(value);
  if (!p) return "—";
  return p.dateOnly ? date(value) : `${p.d}.${p.m}.${p.y} ${p.hh}:${p.mm}`;
}

/** Whole Israel calendar days from today to the value (negative = past). */
export function daysFromToday(value: DateInput, now: Date = new Date()): number | null {
  const p = parts(value);
  if (!p) return null;
  return dayNumber(p) - dayNumber(todayParts(now));
}

/**
 * Relative label under 7 days: "היום 10:42", "אתמול", "לפני 3 ימים", "מחר", "בעוד 3 ימים";
 * otherwise the full date. Put date(value) in the element's title.
 */
export function relative(value: DateInput, now: Date = new Date()) {
  const p = parts(value);
  if (!p) return "—";
  const diff = dayNumber(p) - dayNumber(todayParts(now));
  if (diff === 0) return p.dateOnly ? "היום" : `היום ${p.hh}:${p.mm}`;
  if (diff === -1) return p.dateOnly ? "אתמול" : `אתמול ${p.hh}:${p.mm}`;
  if (diff === 1) return "מחר";
  if (diff < 0 && diff > -7) return `לפני ${daysText(-diff)}`;
  if (diff > 0 && diff < 7) return `בעוד ${daysText(diff)}`;
  return date(value);
}

/** Coarse "how long ago" for last-contact cells: "3 ימים", "2 שבועות", "4 חודשים". */
export function since(value: DateInput, now: Date = new Date()) {
  const diff = daysFromToday(value, now);
  if (diff === null) return "—";
  const days = -diff;
  if (days <= 0) return "היום";
  if (days === 1) return "אתמול";
  if (days < 14) return daysText(days);
  if (days < 60) return weeksText(Math.floor(days / 7));
  if (days < 730) return monthsText(Math.floor(days / 30));
  return yearsText(Math.floor(days / 365));
}

/* ---------- Hebrew counts (number agreement) ---------- */

type CountForms = { one: string; two?: string; many: string };

/**
 * Count + noun with Hebrew number agreement: 1 → `one` ("יום אחד"), 2 → `two` when the noun has a dual
 * ("יומיים"), otherwise "{n} {many}". Zero is the caller's wording ("היום", "אין תוצאות"); here it is "0 {many}".
 */
export function countNoun(n: number, forms: CountForms) {
  if (n === 1) return forms.one;
  if (n === 2 && forms.two) return forms.two;
  return `${count(n)} ${forms.many}`;
}

/** "יום אחד" · "יומיים" · "5 ימים". */
export const daysText = (n: number) => countNoun(n, { one: "יום אחד", two: "יומיים", many: "ימים" });
/** "שבוע" · "שבועיים" · "3 שבועות". */
export const weeksText = (n: number) => countNoun(n, { one: "שבוע", two: "שבועיים", many: "שבועות" });
/** "חודש" · "חודשיים" · "4 חודשים". */
export const monthsText = (n: number) => countNoun(n, { one: "חודש", two: "חודשיים", many: "חודשים" });
/** "שנה" · "שנתיים" · "3 שנים". */
export const yearsText = (n: number) => countNoun(n, { one: "שנה", two: "שנתיים", many: "שנים" });

/**
 * Days since something happened, for "{x} בלי תשובה" / "נשלחה לפני {x}" lines: 0 → "היום", 1 → "יום אחד",
 * 2 → "יומיים", n → "n ימים". Negative or unknown → null.
 */
export function daysAgoText(days: number | null | undefined) {
  if (days === null || days === undefined || !Number.isFinite(days) || days < 0) return null;
  return days === 0 ? "היום" : daysText(Math.floor(days));
}

/** "תוצאה אחת" · "12 תוצאות". */
export const resultsText = (n: number) => countNoun(n, { one: "תוצאה אחת", many: "תוצאות" });

const WEEKDAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
const MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];

const weekday = (p: Parts) => WEEKDAYS[new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay()];

/** Phone activity day headers: "היום" · "אתמול" · "יום שני 7.12". */
export function dayHeader(value: DateInput, now: Date = new Date()) {
  const p = parts(value);
  if (!p) return "—";
  const diff = dayNumber(p) - dayNumber(todayParts(now));
  if (diff === 0) return "היום";
  if (diff === -1) return "אתמול";
  return `יום ${weekday(p)} ${p.d}.${p.m}`;
}

/** Israel calendar key "YYYY-MM-DD" (for grouping by day). */
export function dayKey(value: DateInput) {
  const p = parts(value);
  return p ? `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}` : "";
}

/** "יום רביעי, 9 בדצמבר" (Today context line). */
export function longDate(value: DateInput = new Date()) {
  const p = parts(value);
  return p ? `יום ${weekday(p)}, ${p.d} ב${MONTHS[p.m - 1]}` : "";
}

/* ---------- Numbers and money ---------- */

const moneyFormatters = new Map<string, Intl.NumberFormat>();
function moneyFormatter(currency: string) {
  const key = currency || "ILS";
  let formatter = moneyFormatters.get(key);
  if (!formatter) {
    try {
      formatter = new Intl.NumberFormat("he-IL", { style: "currency", currency: key, maximumFractionDigits: 0, minimumFractionDigits: 0 });
    } catch {
      formatter = new Intl.NumberFormat("he-IL", { style: "currency", currency: "ILS", maximumFractionDigits: 0, minimumFractionDigits: 0 });
    }
    moneyFormatters.set(key, formatter);
  }
  return formatter;
}

const toNumber = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
};

/** "12,400 ₪" (never "(ILS)"). Unknown currency codes fall back to ILS formatting. */
export function money(value: unknown, currency = "ILS") {
  const n = toNumber(value);
  if (n === null) return "—";
  // Strip bidi marks Intl adds so the value reads "12,400 ₪" inside RTL text.
  return moneyFormatter(currency).format(n).replace(/[‎‏ ]/g, (c) => (c === " " ? " " : ""));
}

const currencySymbol = (currency: string) =>
  moneyFormatter(currency).formatToParts(0).find((part) => part.type === "currency")?.value ?? "₪";

/** "103K ₪" / "3.5K ₪" / "1.2M ₪", only inside KPI tiles. */
export function moneyCompact(value: unknown, currency = "ILS") {
  const n = toNumber(value);
  if (n === null) return "—";
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  // One decimal under 10 of a unit ("3.5K", "1.3M"): rounding 3,468 down to "3K" reads 15% off.
  const scaled = (unit: number) => {
    const v = abs / unit;
    return v >= 9.95 ? String(Math.round(v)) : v.toFixed(1).replace(/\.0$/, "");
  };
  const body = abs >= 999_500
    ? `${scaled(1_000_000)}M`
    : abs >= 1000 ? `${scaled(1000)}K` : String(Math.round(abs));
  return `${sign}${body} ${currencySymbol(currency)}`;
}

/** Plain count with he-IL grouping: "1,284". */
export function count(value: unknown) {
  const n = toNumber(value);
  return n === null ? "—" : new Intl.NumberFormat("he-IL", { maximumFractionDigits: 0 }).format(n);
}

/** Job number without thousands separators (wrap in <bdi dir="ltr">). */
export function jobNo(value: unknown) {
  const n = toNumber(value);
  return n === null ? (typeof value === "string" && value ? value : "—") : String(Math.trunc(n));
}

/** Customer code without separators (wrap in <bdi dir="ltr">). */
export function customerCode(value: unknown) {
  if (value === null || value === undefined || value === "") return "";
  const n = toNumber(value);
  return n === null ? String(value) : String(Math.trunc(n));
}

/** BINA status label only: "17 . מבוטלת" → "מבוטלת". */
export function binaStatusLabel(value: string | null | undefined) {
  if (!value) return "—";
  return value.replace(/^\s*\d+\s*[.\-:)]?\s*/, "").trim() || value.trim();
}

/** "שיחה 3", or the bare type when the sequence is unknown. */
export function touchLabel(type: string | null | undefined, seq?: number | null) {
  const label = eventTypeLabel(type);
  return seq ? `${label} ${seq}` : label;
}

/** Hebrew-tolerant query normalisation used before searching (' ׳ ’ are one character). */
export function normalizeQuery(q: string) {
  return q.replace(/[׳’`´]/g, "'").replace(/[״“”]/g, '"').replace(/\s+/g, " ").trim();
}
