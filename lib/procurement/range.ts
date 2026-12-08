import { hebrewDateRange } from "@/lib/format/hebrew";

/**
 * Single source of truth for the procurement default period (decision Q8:
 * stays 24 months). The admin screen, the data layer and the AI all use it,
 * and every answer states the range it actually used.
 */
export const PROCUREMENT_DEFAULT_MONTHS = 24;

export type ProcurementRangeSource = "default" | "requested" | "default_from" | "default_to";

export function israelToday(now: Date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function defaultProcurementFrom(to: string) {
  const start = new Date(`${to}T12:00:00Z`);
  start.setUTCMonth(start.getUTCMonth() - PROCUREMENT_DEFAULT_MONTHS);
  return start.toISOString().slice(0, 10);
}

export function defaultProcurementRange(now: Date = new Date()) {
  const to = israelToday(now);
  return { from: defaultProcurementFrom(to), to };
}

/** Resolves the period and says, in Hebrew, which parts were defaults. */
export function resolveProcurementRange(input: { from?: string; to?: string }, now: Date = new Date()) {
  const to = input.to || israelToday(now);
  const from = input.from || defaultProcurementFrom(to);
  const source: ProcurementRangeSource = input.from && input.to ? "requested" : !input.from && !input.to ? "default" : !input.from ? "default_from" : "default_to";
  const note = source === "requested" ? "טווח שנבחר בשאלה או במסך"
    : source === "default" ? `ברירת מחדל: ${PROCUREMENT_DEFAULT_MONTHS} החודשים האחרונים`
    : source === "default_from" ? `תאריך ההתחלה הוא ברירת מחדל (${PROCUREMENT_DEFAULT_MONTHS} חודשים לפני תאריך הסיום)`
    : "תאריך הסיום הוא ברירת מחדל (היום)";
  return { from, to, source, label: hebrewDateRange(from, to), note };
}
