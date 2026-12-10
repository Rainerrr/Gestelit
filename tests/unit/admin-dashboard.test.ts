import { describe, expect, it } from "vitest";
import { compareText, dashboardRange, isIsoDay, monthLabel, periodTitle, rangeFromParams, rangeQuery, rangeText, spanDays } from "@/lib/dashboard/period";
import { completeMonths, normalizeDashboard, seriesValues, stageLabel } from "@/lib/dashboard/types";
import { attentionItems, allSheets, links, rollingYear, trendPoints } from "@/app/admin/_components/dashboard/dashboard-model";
import { deltaParts } from "@/components/kit/chart/kpi-tile";
import { canOpenPage } from "@/lib/auth/portal-policy";
import { activeNavKey, titleForPath } from "@/lib/nav/app-nav";

const strip = (text: string) => text.replace(/[⁦⁩]/g, "");

describe("dashboard period", () => {
  it("month: 1st → today vs the same days of last month", () => {
    expect(dashboardRange("month", "2026-12-10")).toEqual({ period: "month", from: "2026-12-01", to: "2026-12-10", prevFrom: "2026-11-01", prevTo: "2026-11-10" });
  });

  it("month: clips the comparison to a shorter month (31.3 → 28.2)", () => {
    const range = dashboardRange("month", "2026-03-31");
    expect(range.prevFrom).toBe("2026-02-01");
    expect(range.prevTo).toBe("2026-02-28");
  });

  it("month: January compares with December of the year before", () => {
    const range = dashboardRange("month", "2027-01-05");
    expect([range.prevFrom, range.prevTo]).toEqual(["2026-12-01", "2026-12-05"]);
  });

  it("quarter: same elapsed span of the previous quarter, never past its end", () => {
    const range = dashboardRange("quarter", "2026-12-10");
    expect([range.from, range.to, range.prevFrom, range.prevTo]).toEqual(["2026-10-01", "2026-12-10", "2026-07-01", "2026-09-09"]);
    expect(spanDays({ from: range.from, to: range.to })).toBe(spanDays({ from: range.prevFrom, to: range.prevTo }));
    const end = dashboardRange("quarter", "2026-12-31");
    expect(end.prevTo).toBe("2026-09-30");
  });

  it("year: 1.1 → today vs the same dates last year (29.2 clipped)", () => {
    expect(dashboardRange("year", "2026-12-10")).toMatchObject({ from: "2026-01-01", prevFrom: "2025-01-01", prevTo: "2025-12-10" });
    expect(dashboardRange("year", "2028-02-29").prevTo).toBe("2027-02-28");
  });

  it("custom: swaps a reversed range, caps at today, compares with the same length right before", () => {
    const range = dashboardRange("custom", "2026-12-10", { from: "2026-12-20", to: "2026-11-01" });
    expect([range.from, range.to]).toEqual(["2026-11-01", "2026-12-10"]);
    expect(range.prevTo).toBe("2026-10-31");
    expect(spanDays({ from: range.prevFrom, to: range.prevTo })).toBe(spanDays(range));
  });

  it("custom without valid dates falls back to this month", () => {
    expect(dashboardRange("custom", "2026-12-10", { from: "2026-02-31", to: null }).period).toBe("month");
    expect(isIsoDay("2026-02-31")).toBe(false);
  });

  it("reads and writes the URL (?period=&from=&to=), this month being the default", () => {
    const params = new URLSearchParams("period=custom&from=2026-10-01&to=2026-10-31");
    const range = rangeFromParams(params, "2026-12-10");
    expect(rangeQuery(range)).toBe("period=custom&from=2026-10-01&to=2026-10-31");
    expect(rangeQuery(rangeFromParams(new URLSearchParams("period=bogus"), "2026-12-10"))).toBe("");
    expect(rangeQuery(rangeFromParams(new URLSearchParams("period=year"), "2026-12-10"))).toBe("period=year");
  });

  it("labels in Hebrew, ranges isolated left-to-right", () => {
    expect(periodTitle(dashboardRange("month", "2026-12-10"))).toBe("דצמבר 2026");
    expect(periodTitle(dashboardRange("quarter", "2026-12-10"))).toBe("רבעון 4 · 2026");
    expect(strip(compareText(dashboardRange("month", "2026-12-10")))).toBe("מול 1.11–10.11");
    expect(strip(compareText(dashboardRange("month", "2027-01-05")))).toBe("מול 1.12.2026–5.12.2026");
    expect(strip(compareText(dashboardRange("year", "2026-12-10")))).toBe("מול 2025 (1.1–10.12)");
    expect(rangeText({ from: "2026-12-01", to: "2026-12-10" }).startsWith("⁦")).toBe(true);
    expect(strip(rangeText({ from: "2025-12-01", to: "2026-01-10" }))).toBe("1.12.2025–10.1.2026");
    expect(monthLabel("2026-03", { short: true, year: false })).toBe("מרץ");
    expect(monthLabel("2026-01")).toBe("ינואר 2026");
  });
});

const months = (start: string, values: number[]) => {
  const [y, m] = start.split("-").map(Number);
  return values.map((v, i) => {
    const at = new Date(Date.UTC(y, m - 1 + i, 1));
    return { m: `${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, "0")}`, v, n: 1 };
  });
};

const RAW = {
  asOf: "2026-12-10T10:00:00Z",
  today: "2026-12-10",
  revenue: { current: "229558", previous: 278455, invoices: 18, months: months("2024-12", Array.from({ length: 25 }, (_, i) => 100 + i)), top: [{ code: 7001, name: "תיאטרון הבמה", amount: 1000, count: 2 }], firstAt: "2025-01-01T00:00:00Z" },
  orders: { received: 14, prevReceived: 17, open: 38, late: 10, stages: [{ code: "8", label: "8 . בדפוס", open: 9, late: 3, dueWeek: 2, quantity: 1000 }], months: [] },
  debt: { total: 2000, overdue: 500, buckets: [{ key: "current", amount: 1500, docs: 3 }, { key: "90+", amount: 500, docs: 1 }], week: 300, weekDocs: 2, topOverdue: [] },
  purchasing: { current: 97627, previous: 27500, months: [], top: [{ code: 5001, name: "נוי למינציה", amount: 50000, count: 9, invoices: 3 }] },
  sales: { current: 54, previous: 9, overdueFollowUps: 32, reps: [{ id: "u1", name: "רוני כהן", activities: 39, meetings: 6, calls: 23, won: 6, overdue: 16 }], months: [] },
  attention: { lateJobs: 4, dueTodayJobs: 2, toRelease: 20, openMalfunctions: 0 },
};

describe("dashboard payload", () => {
  const data = normalizeDashboard(RAW, dashboardRange("month", "2026-12-10"));

  it("normalizes numbers and fills every aging bucket in order", () => {
    expect(data.revenue.current).toBe(229558);
    expect(data.debt.buckets.map((b) => b.key)).toEqual(["current", "1-30", "31-60", "61-90", "90+"]);
    expect(data.debt.buckets[1]).toEqual({ key: "1-30", amount: 0, docs: 0 });
    expect(data.orders.stages[0].label).toBe("בדפוס");
    expect(normalizeDashboard(null, data.range).revenue.months).toEqual([]);
    // The page normalizes the route's (already normalized) answer again: it must be idempotent.
    expect(normalizeDashboard(JSON.parse(JSON.stringify(data)), data.range)).toEqual(data);
  });

  it("stage labels drop BINA's numeric prefix", () => {
    expect(stageLabel("14 . מוכן למשלוח", "14")).toBe("מוכן למשלוח");
    expect(stageLabel(null, "3")).toBe("סטטוס 3");
  });

  it("trend: last 12 months, each beside the same month a year earlier; the running month is partial", () => {
    const points = trendPoints(data.revenue.months, data.today);
    expect(points).toHaveLength(12);
    expect(points[11]).toMatchObject({ key: "2026-12", value: 124, compare: 112, partial: true, title: "דצמבר 2026", compareTitle: "דצמבר 2025" });
    expect(points[0]).toMatchObject({ key: "2026-01", compare: 101, partial: false, label: "ינו׳" });
  });

  it("rolling year: the last 12 complete months against the 12 before", () => {
    const year = rollingYear(data.revenue.months, data.today);
    expect(year).toMatchObject({ from: "2025-12", to: "2026-11" });
    expect(year?.current).toBe(Array.from({ length: 12 }, (_, i) => 112 + i).reduce((a, b) => a + b, 0));
    expect(year?.previous).toBe(Array.from({ length: 12 }, (_, i) => 100 + i).reduce((a, b) => a + b, 0));
    expect(rollingYear(data.revenue.months.slice(-10), data.today)).toBeNull();
  });

  it("sparks: 12 complete months, gaps before the source started", () => {
    const { months: shown, values } = completeMonths(data.revenue.months, data.today, "2026-06-15T00:00:00Z");
    expect(shown.map((p) => p.month)).toEqual(Array.from({ length: 12 }, (_, i) => `${i === 0 ? "2025-12" : `2026-${String(i).padStart(2, "0")}`}`));
    expect(values.slice(0, 6)).toEqual([null, null, null, null, null, null]);
    expect(values[6]).toBe(118);
    expect(seriesValues([], null)).toEqual([]);
  });

  it("needs attention: non-zero only, late before due before the rest", () => {
    const items = attentionItems(data, (v) => `${v} ₪`);
    expect(items.map((item) => item.key)).toEqual(["lateJobs", "dueToday", "followUps", "toRelease", "debtWeek"]);
    expect(items[0]).toMatchObject({ count: 4, href: "/admin/jobs?f=late", tone: "late" });
    expect(items.find((item) => item.key === "debtWeek")?.detail).toBe("300 ₪");
  });

  it("links open the lists behind the numbers, with the same period", () => {
    expect(links.purchasing(data.range)).toBe("/purchasing?period=custom&from=2026-12-01&to=2026-12-10&group=supplier");
    expect(links.rep(data.range, "u1")).toBe("/sales/activity?scope=team&period=custom&from=2026-12-01&to=2026-12-10&logger=u1");
    expect(links.customer(7001)).toBe("/sales/clients/bina%3A7001");
    expect(links.debtBucket("90+")).toBe("/purchasing/finance?aging=90%2B");
  });

  it("Excel: one workbook, a summary sheet first, money columns typed", () => {
    const sheets = allSheets(data);
    expect(sheets[0].name).toBe("סיכום");
    expect(sheets.map((s) => s.name)).toContain("גיול חוב לקוחות");
    const revenue = sheets.find((s) => s.name === "הכנסות לפי חודש");
    expect(revenue?.columns.find((c) => c.key === "value")?.type).toBe("money");
    expect(revenue?.rows).toHaveLength(25);
  });
});

describe("KPI delta", () => {
  it("percent with a base, coloured only when the good direction is declared", () => {
    expect(deltaParts({ current: 120, previous: 100, good: "up", compare: "" })).toMatchObject({ text: "▲ 20%", tone: "ok" });
    expect(deltaParts({ current: 80, previous: 100, good: "up", compare: "" })).toMatchObject({ text: "▼ 20%", tone: "late" });
    expect(deltaParts({ current: 80, previous: 100, compare: "" })).toMatchObject({ tone: "neutral" });
  });

  it("no base: the absolute change, never ∞%; under 1% reads as no change", () => {
    expect(deltaParts({ current: 5, previous: 0, good: "up", compare: "" }).text).toBe("▲ 5");
    expect(deltaParts({ current: 1000, previous: 1004, good: "up", compare: "" })).toMatchObject({ text: "ללא שינוי", tone: "neutral" });
  });
});

describe("routes", () => {
  it("/admin is the dashboard (admin only); the operational board lives at /admin/today", () => {
    expect(titleForPath("/admin")).toBe("תמונת מצב");
    expect(titleForPath("/admin/today")).toBe("היום");
    expect(activeNavKey("/admin/today")).toBe("today");
    expect(canOpenPage("admin", "/admin/today")).toBe(true);
    expect(canOpenPage("purchasing", "/admin/today")).toBe(false);
    expect(canOpenPage("purchasing", "/admin")).toBe(false);
  });
});

