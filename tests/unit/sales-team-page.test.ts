import { describe, expect, it } from "vitest";
import { activityHref, dormantHref, periodWinRate, sortValue, splitInvoiced, type TeamRep } from "@/components/sales/team/use-team-data";
import { periodBounds } from "@/lib/sales/data/activity";

const rep = (patch: Partial<TeamRep> = {}): TeamRep => ({
  id: "u1", name: "יוסי", activities: 52, call: 41, meeting: 5, email: 6, meeting_set: 4, quote_sent: 8, won: 3, lost: 2,
  overdue: 3, winRate: 38.5, invoiced: null, notContactedThisMonth: 4, ownedCustomers: 20, ...patch,
});

const params = (href: string) => new URL(href, "http://x").searchParams;

describe("team cell links (spec §4.8)", () => {
  it("rep row links to the team activity table with the same period", () => {
    const href = activityHref({ period: "week" }, "u1");
    expect(href.startsWith("/sales/activity?")).toBe(true);
    expect(Object.fromEntries(params(href))).toEqual({ scope: "team", logger: "u1", period: "week" });
  });

  it("each metric adds its own filter", () => {
    expect(params(activityHref({ period: "month" }, "u1", "call")).get("type")).toBe("call");
    expect(params(activityHref({ period: "month" }, "u1", "email")).get("type")).toBe("email");
    expect(params(activityHref({ period: "month" }, "u1", "meeting_set")).get("outcome")).toBe("meeting_set");
    expect(params(activityHref({ period: "month" }, "u1", "quote_sent")).get("outcome")).toBe("quote_sent");
    expect(params(activityHref({ period: "month" }, "u1", "lost")).get("outcome")).toBe("lost");
  });

  it("overdue links to open follow-ups past their date, without a period or a status (same set the summary counts)", () => {
    const query = params(activityHref({ period: "week" }, "u1", "overdue"));
    expect(query.has("status")).toBe(false);
    expect(query.get("due")).toBe("overdue");
    expect(query.has("period")).toBe(false);
  });

  it("quarter and custom become an explicit range", () => {
    const quarter = params(activityHref({ period: "quarter" }, "u1"));
    const bounds = periodBounds("quarter");
    expect(quarter.get("period")).toBe("custom");
    expect(quarter.get("from")).toBe(bounds?.from);
    expect(quarter.get("to")).toBe(bounds?.to);
    const custom = params(activityHref({ period: "custom", from: "2026-11-01", to: "2026-11-30" }, null, "won"));
    expect(Object.fromEntries(custom)).toEqual({ scope: "team", period: "custom", from: "2026-11-01", to: "2026-11-30", outcome: "won" });
  });

  it("dormant owner link uses the month bucket", () => {
    expect(Object.fromEntries(params(dormantHref("u2")))).toEqual({ view: "dormant", bucket: "month", owner: "u2" });
  });
});

describe("team helpers", () => {
  it("puts ILS first among invoiced currencies", () => {
    const split = splitInvoiced([{ currency: "USD", amount: 900, count: 1 }, { currency: "ILS", amount: 100, count: 2 }]);
    expect(split?.primary.currency).toBe("ILS");
    expect(split?.others.map((row) => row.currency)).toEqual(["USD"]);
    expect(splitInvoiced([])).toBeNull();
  });

  it("sorts by any column", () => {
    expect(sortValue(rep(), "activities")).toBe(52);
    expect(sortValue(rep(), "breakdown")).toBe(52);
    expect(sortValue(rep({ winRate: null }), "winRate")).toBe(-1);
    expect(sortValue(rep(), "name")).toBe("יוסי");
  });
});

describe("period win rate (round 2: matches נסגרו / לא נסגרו)", () => {
  it("is won / (won + lost) of the same row", () => {
    expect(periodWinRate(2, 1)).toBeCloseTo(66.67, 1);
    expect(periodWinRate(5, 4)).toBeCloseTo(55.56, 1);
    expect(periodWinRate(13, 8)).toBeCloseTo(61.9, 1);
    expect(periodWinRate(3, 0)).toBe(100);
  });

  it("is null (shown as —) when nothing closed in the period or outcomes are unavailable", () => {
    expect(periodWinRate(0, 1)).toBe(0);
    expect(periodWinRate(0, 0)).toBeNull();
    expect(periodWinRate(null, null)).toBeNull();
  });
});
