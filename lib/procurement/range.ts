import { hebrewDateRange } from "@/lib/format/hebrew";

/**
 * Single source of truth for the procurement default period. Decision Q8 kept 24 months; the client
 * asked for year to date (plan G5, meeting 9 Dec 2026 B4), so the default is now 1 January of the
 * current Israel year to today. The admin screen, the data layer and the AI all use it, and every
 * answer states the range it actually used.
 */
export const PROCUREMENT_DEFAULT_PERIOD = "year_to_date" as const;

export type ProcurementRangeSource = "default" | "requested" | "default_from" | "default_to";

export function israelToday(now: Date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** 1 January of the year of `to` (YYYY-MM-DD). */
export function defaultProcurementFrom(to: string) {
  return `${to.slice(0, 4)}-01-01`;
}

export function defaultProcurementRange(now: Date = new Date()) {
  const to = israelToday(now);
  return { from: defaultProcurementFrom(to), to };
}

function monthsBefore(date: string, months: number) {
  const start = new Date(`${date}T12:00:00Z`);
  start.setUTCMonth(start.getUTCMonth() - months);
  return start.toISOString().slice(0, 10);
}

export type ProcurementRangePreset = { key: "ytd" | "12m" | "last_year" | "24m"; label: string; from: string; to: string };

/** The range chips on the procurement screen, in display order. */
export function procurementRangePresets(now: Date = new Date()): ProcurementRangePreset[] {
  const today = israelToday(now);
  const lastYear = String(Number(today.slice(0, 4)) - 1);
  return [
    { key: "ytd", label: "מתחילת השנה", from: defaultProcurementFrom(today), to: today },
    { key: "12m", label: "12 חודשים", from: monthsBefore(today, 12), to: today },
    { key: "last_year", label: "שנה קודמת", from: `${lastYear}-01-01`, to: `${lastYear}-12-31` },
    { key: "24m", label: "24 חודשים", from: monthsBefore(today, 24), to: today },
  ];
}

/** Resolves the period and says, in Hebrew, which parts were defaults. */
export function resolveProcurementRange(input: { from?: string; to?: string }, now: Date = new Date()) {
  const to = input.to || israelToday(now);
  const from = input.from || defaultProcurementFrom(to);
  const source: ProcurementRangeSource = input.from && input.to ? "requested" : !input.from && !input.to ? "default" : !input.from ? "default_from" : "default_to";
  const note = source === "requested" ? "טווח שנבחר בשאלה או במסך"
    : source === "default" ? "ברירת מחדל: מתחילת השנה ועד היום"
    : source === "default_from" ? "תאריך ההתחלה הוא ברירת מחדל (1 בינואר של שנת תאריך הסיום)"
    : "תאריך הסיום הוא ברירת מחדל (היום)";
  return { from, to, source, label: hebrewDateRange(from, to), note };
}
