import { describe, expect, it } from "vitest";
import { applyFilterPatch, parseFilters } from "@/lib/sales/url-state";
import { activityKey } from "@/lib/sales/data/activity";
import {
  MANAGER_SCHEMA,
  REP_SCHEMA,
  effectivePeriod,
  emptyReportText,
  periodPresets,
  toAdapterFilters,
  type ActivitySchema,
} from "@/components/sales/activity/activity-filters";

/** /sales/activity URL schema (spec §4.5): role defaults and the inbound links of P2, P5, P6 and the customer page. */

const parse = (schema: ActivitySchema, query: string) => parseFilters(schema, new URLSearchParams(query));
const apiQuery = (schema: ActivitySchema, query: string) => {
  const values = parse(schema, query);
  const filters = toAdapterFilters(values, values.scope ?? schema.scope.default, new URLSearchParams(query).has("period"));
  return JSON.parse(activityKey({ ...filters, pageSize: 50 }).slice("activities:".length)) as Record<string, unknown>;
};

describe("activity filters", () => {
  it("defaults: rep → my customers, manager → team, both a week", () => {
    expect(parse(REP_SCHEMA, "").scope).toBe("my-customers");
    expect(parse(MANAGER_SCHEMA, "").scope).toBe("team");
    expect(apiQuery(REP_SCHEMA, "")).toMatchObject({ scope: "my_customers", period: "week" });
    expect(apiQuery(MANAGER_SCHEMA, "")).toMatchObject({ scope: "team", period: "week" });
  });

  it("a rep never sends team scope, even from a team link", () => {
    expect(apiQuery(REP_SCHEMA, "scope=team&owner=u1")).toMatchObject({ scope: "my_customers" });
    expect(apiQuery(REP_SCHEMA, "scope=team&owner=u1").ownerId).toBeUndefined();
  });

  it("team cell link: logger + status + due=overdue", () => {
    const id = "11111111-2222-3333-4444-555555555555";
    expect(apiQuery(MANAGER_SCHEMA, `scope=team&logger=${id}&status=follow_up&due=overdue&period=quarter`)).toMatchObject({
      scope: "team", loggerId: id, status: "follow_up", due: "overdue", period: "custom",
    });
    expect(periodPresets("quarter")).toContain("quarter");
    expect(periodPresets("week")).not.toContain("quarter");
  });

  it("Today/Team 'באיחור' link without a period has no date window (counts are not period-bound)", () => {
    const id = "11111111-2222-3333-4444-555555555555";
    const q = apiQuery(MANAGER_SCHEMA, `scope=team&logger=${id}&status=follow_up&due=overdue`);
    expect(q).toMatchObject({ scope: "team", loggerId: id, status: "follow_up", due: "overdue" });
    expect(q.period).toBeUndefined();
    expect(effectivePeriod(parse(MANAGER_SCHEMA, "due=overdue"), false)).toBeNull();
    expect(apiQuery(MANAGER_SCHEMA, "due=overdue&period=month")).toMatchObject({ period: "month" });
    expect(apiQuery(MANAGER_SCHEMA, "status=follow_up")).toMatchObject({ period: "week" });
  });

  it("logger is dropped for 'mine'; owner only with team", () => {
    expect(apiQuery(MANAGER_SCHEMA, "scope=mine&logger=a,b").loggerId).toBeUndefined();
    expect(apiQuery(MANAGER_SCHEMA, "scope=my-customers&owner=x").ownerId).toBeUndefined();
    expect(apiQuery(MANAGER_SCHEMA, "scope=team&owner=x").ownerId).toBe("x");
    expect(apiQuery(REP_SCHEMA, "logger=a,b").loggerId).toBe("a,b");
  });

  it("AI deep link: q is the question, not a text search", () => {
    const q = apiQuery(REP_SCHEMA, "client=bina:7016&period=month&from_ai=1&q=" + encodeURIComponent("מה רשמתי"));
    expect(q).toMatchObject({ clientRef: "bina:7016", period: "month" });
    expect(q.search).toBeUndefined();
    expect(apiQuery(REP_SCHEMA, "q=דגימה").search).toBe("דגימה");
  });

  it("custom period without a start date falls back to a week", () => {
    expect(effectivePeriod(parse(REP_SCHEMA, "period=custom"))).toBe("week");
    expect(apiQuery(REP_SCHEMA, "period=custom&from=2026-11-01&to=2026-11-30")).toMatchObject({
      period: "custom", dateFrom: "2026-11-01", dateTo: "2026-11-30",
    });
  });

  it("role defaults are not written to the URL; changing a filter resets the page", () => {
    expect(applyFilterPatch(MANAGER_SCHEMA, new URLSearchParams(""), { scope: "team", period: "week" })).toBe("");
    expect(applyFilterPatch(REP_SCHEMA, new URLSearchParams("page=3"), { type: "call" }, { resetKeys: ["page"] })).toBe("type=call");
  });
});

describe("empty state follows the period (round 2)", () => {
  it("names the selected period", () => {
    expect(emptyReportText("today", "my-customers")).toBe("עדיין לא דווח היום על הלקוחות שלך.");
    expect(emptyReportText("week", "my-customers")).toBe("עדיין לא דווח השבוע על הלקוחות שלך.");
    expect(emptyReportText("month", "mine")).toBe("עדיין לא דיווחת החודש.");
    expect(emptyReportText("yesterday", "my-customers")).toBe("לא דווח אתמול על הלקוחות שלך.");
    expect(emptyReportText("custom", "my-customers")).toBe("לא דווח בתקופה הזו על הלקוחות שלך.");
    expect(emptyReportText(null, "mine")).toBe("לא דיווחת בתקופה הזו.");
  });
});
