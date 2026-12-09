import { addDays, isIsoDate, israelDate, SALES_TIME_ZONE } from "@/lib/sales/dates";

/**
 * Period chips of the activity report (A4): היום / אתמול / שבוע / חודש / 90 / שנה / טווח.
 * Every preset is whole Israel calendar days ending today: week = the last 7 days, month = the last 30,
 * "90" = the last 90, year = the last 365 (today included). "custom" takes from/to dates (YYYY-MM-DD).
 */
export const SALES_ACTIVITY_PERIODS = ["today", "yesterday", "week", "month", "90", "year", "custom"] as const;
export type SalesActivityPeriod = (typeof SALES_ACTIVITY_PERIODS)[number];

export type SalesActivityPeriodRange = {
  preset: SalesActivityPeriod;
  /** First Israel calendar day in the range (YYYY-MM-DD). */
  fromDate: string;
  /** Last Israel calendar day in the range (YYYY-MM-DD). */
  toDate: string;
  /** Instant of fromDate 00:00 Israel time (ISO, UTC). */
  from: string;
  /** Last millisecond of toDate in Israel time (ISO, UTC). */
  to: string;
};

const PRESET_DAYS: Record<Exclude<SalesActivityPeriod, "today" | "yesterday" | "custom">, number> = {
  week: 7,
  month: 30,
  "90": 90,
  year: 365,
};

export function isSalesActivityPeriod(value: unknown): value is SalesActivityPeriod {
  return typeof value === "string" && (SALES_ACTIVITY_PERIODS as readonly string[]).includes(value);
}

/** Minutes east of UTC for Israel at the given instant (120 in winter, 180 in summer). */
function israelOffsetMinutes(at: number) {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: SALES_TIME_ZONE, timeZoneName: "longOffset" })
    .formatToParts(new Date(at))
    .find((part) => part.type === "timeZoneName")?.value ?? "GMT+02:00";
  const match = /GMT([+-])(\d{2}):?(\d{2})?/.exec(name);
  if (!match) return 120;
  const minutes = Number(match[2]) * 60 + Number(match[3] ?? 0);
  return match[1] === "-" ? -minutes : minutes;
}

/** The UTC instant of 00:00 Israel time on the given calendar day. */
export function israelMidnight(date: string): number {
  const guess = Date.parse(`${date}T00:00:00Z`);
  const first = guess - israelOffsetMinutes(guess) * 60_000;
  // Re-check at the candidate instant: the offset may differ across a DST change.
  return guess - israelOffsetMinutes(first) * 60_000;
}

function rangeFor(preset: SalesActivityPeriod, fromDate: string, toDate: string): SalesActivityPeriodRange {
  return {
    preset,
    fromDate,
    toDate,
    from: new Date(israelMidnight(fromDate)).toISOString(),
    to: new Date(israelMidnight(addDays(toDate, 1)) - 1).toISOString(),
  };
}

/**
 * Resolves a period chip to Israel-day bounds. Returns null when no period was asked for.
 * Throws SALES_PERIOD_INVALID for an unknown preset or a bad custom range.
 */
export function resolveSalesActivityPeriod(
  input: { period?: string | null; dateFrom?: string | null; dateTo?: string | null },
  now: Date = new Date(),
): SalesActivityPeriodRange | null {
  const period = input.period?.trim();
  if (!period) return null;
  if (!isSalesActivityPeriod(period)) throw new Error("SALES_PERIOD_INVALID");
  const today = israelDate(now);
  if (period === "today") return rangeFor(period, today, today);
  if (period === "yesterday") {
    const yesterday = addDays(today, -1);
    return rangeFor(period, yesterday, yesterday);
  }
  if (period === "custom") {
    const fromDate = input.dateFrom?.trim().slice(0, 10) ?? "";
    const toDate = input.dateTo?.trim().slice(0, 10) || today;
    if (!isIsoDate(fromDate) || !isIsoDate(toDate) || fromDate > toDate) throw new Error("SALES_PERIOD_INVALID");
    return rangeFor(period, fromDate, toDate);
  }
  return rangeFor(period, addDays(today, -(PRESET_DAYS[period] - 1)), today);
}
