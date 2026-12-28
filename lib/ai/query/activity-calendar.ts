import { israelMidnight } from "@/lib/sales/activity-period";
import { addDays, isIsoDate } from "@/lib/sales/dates";
import type { SalesAnalyticsPlan } from "./plan";

type Filter = NonNullable<SalesAnalyticsPlan["filters"]>[number];

// Date-only filters are Israel business days. Use an exclusive upper bound, even
// on 23/25-hour days. Never truncate a timestamp carrying an explicit offset.
function dayFilter(filter: Filter): Filter[] {
  const { column, op, value } = filter;
  if (column !== "event_at" || typeof value !== "string") return [filter];
  // Older admin exports used a timezone-less 23:59:59 to denote the whole day.
  const day =
    op === "lte"
      ? value.replace(/T23:59:59(?:\.999)?$/, "")
      : op === "gte" || op === "lt"
        ? value.replace(/T00:00:00(?:\.000)?$/, "")
        : value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return [filter];
  if (!isIsoDate(day)) throw new Error("AI_QUERY_PLAN_INVALID");
  const lower: Filter = { column, op: "gte", value: day };
  const upper: Filter = { column, op: "lt", value: addDays(day, 1) };
  switch (op) {
    case "eq":
      return [lower, upper];
    case "gte":
      return [lower];
    case "lte":
      return [upper];
    case "gt":
      return [{ ...lower, value: upper.value }];
    case "lt":
      return [{ ...upper, value: day }];
    // A whole-day exclusion would require OR, which the closed plan cannot express.
    default:
      throw new Error("AI_QUERY_PLAN_INVALID");
  }
}

export function activityInstants(plan: SalesAnalyticsPlan): SalesAnalyticsPlan {
  if (!plan.filters) return plan;
  const filters = plan.filters
    .flatMap(dayFilter)
    .map((filter) =>
      filter.column === "event_at" && isIsoDate(filter.value)
        ? { ...filter, value: new Date(israelMidnight(filter.value)).toISOString() }
        : filter,
    );
  if (filters.length > 8) throw new Error("AI_QUERY_PLAN_INVALID");
  return { ...plan, filters };
}

// Replace an aggregate with the team board only when its inclusive day range
// is equivalent. Partial days must stay on the original query path.
export function activityBoardDays(filters: Filter[], today: string) {
  let from = "",
    until = "";
  for (const f of filters.flatMap(dayFilter)) {
    if (f.column !== "event_at" || !isIsoDate(f.value)) return null;
    if (f.op === "gte") from = f.value > from ? f.value : from;
    else if (f.op === "lt") until = !until || f.value < until ? f.value : until;
    else return null;
  }
  const to = until ? addDays(until, -1) : today;
  return from && from <= to ? { from, to } : null;
}
