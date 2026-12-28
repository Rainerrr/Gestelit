import { describe, expect, it } from "vitest";
import { activityInstants } from "@/lib/ai/query/activity-calendar";
import { boardRangeFromPlan } from "@/lib/ai/tables/sales-activity-table";
import type { SalesAnalyticsPlan } from "@/lib/ai/query/plan";
type Filters = NonNullable<SalesAnalyticsPlan["filters"]>;
const plan = (filters: Filters): SalesAnalyticsPlan => ({
  dataset: "sales_activity",
  groupBy: ["salesperson"],
  measures: [{ op: "count" }],
  filters,
});
const day = (value: string): Filters => [
  { column: "event_at", op: "gte", value },
  { column: "event_at", op: "lte", value },
];

describe("Israel days in sales queries and team boards", () => {
  it.each([
    ["2026-12-24", "2026-12-23T22:00:00.000Z", "2026-12-24T22:00:00.000Z"],
    ["2026-07-01", "2026-06-30T21:00:00.000Z", "2026-07-01T21:00:00.000Z"],
    ["2026-03-27", "2026-03-26T22:00:00.000Z", "2026-03-27T21:00:00.000Z"],
    ["2026-10-25", "2026-10-24T21:00:00.000Z", "2026-10-25T22:00:00.000Z"],
  ])("covers the entire day %s including both clock changes", (value, start, end) => {
    const input = plan(day(value));
    const expected = [
      { column: "event_at", op: "gte", value: start },
      { column: "event_at", op: "lt", value: end },
    ];
    expect(activityInstants(input).filters).toEqual(expected);
    expect(activityInstants(plan([{ column: "event_at", op: "eq", value }])).filters).toEqual(expected);
    expect(activityInstants(activityInstants(input)).filters).toEqual(expected);
    expect(input.filters).toEqual(day(value));
    expect(boardRangeFromPlan(input, "team")).toEqual({ from: value, to: value });
  });
  it("never adds a second day to an exclusive end or excludes the final fractional second", () => {
    const halfOpen = plan([
      { column: "event_at", op: "gte", value: "2026-12-24" },
      { column: "event_at", op: "lt", value: "2026-12-25" },
    ]);
    const legacy = plan([
      { column: "event_at", op: "gte", value: "2026-12-24" },
      { column: "event_at", op: "lte", value: "2026-12-24T23:59:59" },
    ]);
    expect(activityInstants(legacy)).toEqual(activityInstants(halfOpen));
    expect(boardRangeFromPlan(halfOpen, "team")).toEqual({ from: "2026-12-24", to: "2026-12-24" });
  });
  it("preserves explicit instants, names and follow-up dates and never broadens them into a team board", () => {
    const timed = plan([
      { column: "event_at", op: "gte", value: "2026-12-24T12:00:00+02:00" },
      { column: "event_at", op: "lt", value: "2026-12-24T15:00:00Z" },
    ]);
    expect(activityInstants(timed)).toEqual(timed);
    expect(boardRangeFromPlan(timed, "team")).toBeNull();
    const others = plan([
      { column: "salesperson", op: "eq", value: "Example" },
      { column: "next_action_date", op: "lte", value: "2026-12-24" },
    ]);
    expect(activityInstants(others)).toEqual(others);
    expect(boardRangeFromPlan(others, "team")).toBeNull();
  });
  it("fails closed on invalid dates and never drops filters when expanding equality", () => {
    expect(() => activityInstants(plan(day("2026-02-29")))).toThrow("INVALID");
    expect(() => activityInstants(plan(Array(8).fill({ column: "event_at", op: "eq", value: "2026-12-24" })))).toThrow(
      "INVALID",
    );
  });
});
