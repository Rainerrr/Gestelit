/** Business dates for sales reminders are Israel calendar days, not UTC days. */
export const SALES_TIME_ZONE = "Asia/Jerusalem";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Calendar date (YYYY-MM-DD) in Israel for the given instant. */
export function israelDate(at: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: SALES_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(at);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Whole calendar days from `from` to `to` (both YYYY-MM-DD). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/** First day of the month for YYYY-MM or YYYY-MM-DD; null when invalid. */
export function monthStart(value: string | null | undefined, fallback: string): string | null {
  const raw = value?.trim() || fallback;
  const candidate = /^\d{4}-\d{2}$/.test(raw) ? `${raw}-01` : raw;
  if (!isIsoDate(candidate)) return null;
  return `${candidate.slice(0, 7)}-01`;
}
