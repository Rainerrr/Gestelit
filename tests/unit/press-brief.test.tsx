// @vitest-environment jsdom
import React, { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { DashboardBrief, type Topic } from "@/app/admin/_components/dashboard/dashboard-brief";
import { FloorExceptions } from "@/app/admin/_components/dashboard/floor-exceptions";
import { DashboardPage } from "@/app/admin/_components/dashboard/dashboard-page";
import { BarList } from "@/components/ai/viz/bar-list";
import { dashboardRange, israelToday } from "@/lib/dashboard/period";
import { normalizeDashboard } from "@/lib/dashboard/types";
import type { AiChartArtifact } from "@/lib/ai/charts/types";

const source = vi.hoisted(() => vi.fn());
vi.mock("@/app/admin/_components/home/use-source", () => ({ useSource: source }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/admin", useRouter: () => ({ replace: vi.fn() }), useSearchParams: () => new URLSearchParams(),
}));
const [open, ask] = vi.hoisted(() => [vi.fn(), vi.fn()]);
vi.mock("@/components/ai/assistant-dock", () => ({ useAssistantDock: () => ({ open, ask, available: true }) }));
afterEach(() => { cleanup(); open.mockClear(); ask.mockClear(); });

const data = normalizeDashboard({
  revenue: { current: 1024, previous: 768 },
  orders: { open: 60, late: 17, stages: [{ code: "8", label: "דפוס", late: 6 }] },
  attention: { lateJobs: 4 },
}, dashboardRange("month", "2026-12-23"));

function Brief() {
  const [topic, setTopic] = useState<Topic>("production");
  return <DashboardBrief selected={topic} setSelected={setTopic} data={data} />;
}

const chart: AiChartArtifact = {
  id: "chart", type: "bar_list", title: "איחורים", xLabel: "שלב", xType: "category", unit: "count",
  series: [{ key: "late", label: "באיחור" }], points: [{ x: "דפוס", values: [6] }, { x: "כריכה", values: [4] }],
  rows: 2, columns: 2, generatedAt: "2026-12-23", downloadUrl: "/test", filename: "test.xlsx",
};

describe("Operations brief and assistant drill-down", () => {
  it("keeps orders separate from released jobs and prepares an editable question", () => {
    render(<Brief />);
    expect(screen.getByRole("heading").textContent).toContain("17 הזמנות באיחור");
    fireEvent.click(screen.getByRole("button", { name: /המלצה לתעדוף/ }));
    expect(open).toHaveBeenCalledWith({ prefill: expect.stringContaining("בין הזמנות בבינה לעבודות") });
  });
  it("carries the selected stage into the draft and picker without a request", () => {
    const orders = { ...data.orders, stages: [
      ...data.orders.stages, { label: "כריכה", code: "9", late: 4, dueWeek: 2, open: 9, quantity: 40 },
    ] };
    render(<DashboardBrief data={{ ...data, orders }} selected="production" setSelected={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "כריכה · 4 באיחור" }));
    expect(screen.getByText(/ועוד 2 לאספקה תוך 7 ימים/)).toBeTruthy();
    fireEvent.click(screen.getByText("המלצה לתעדוף"));
    expect(open).toHaveBeenCalledWith({ prefill: expect.stringContaining("התמקד בשלב כריכה") });
    fireEvent.click(screen.getByRole("button", { name: /בדיקת איחורים · כריכה/ }));
    expect(screen.getByRole("button", { name: "בחירת כריכה לפירוט" }).getAttribute("aria-pressed")).toBe("true");
    expect(ask).not.toHaveBeenCalled();
  });
  it("keeps floor counts out of the BINA summary and does not invent a denominator", () => {
    const { rerender } = render(<DashboardBrief selected="production" setSelected={vi.fn()} data={data} />);
    expect(screen.getByText(/מתוך/).textContent).toContain("מתוך 60 פתוחות");
    expect(screen.getByText(/מתוך/).textContent).toContain("28%");
    expect(screen.queryByText(/עבודות באיחור/)).toBeNull();
    rerender(<DashboardBrief selected="production" setSelected={vi.fn()} data={{...data, orders: {...data.orders, open: 0}}} />);
    expect(screen.queryByText("28%")).toBeNull();
    expect(screen.getByText(/מהאיחורים/).textContent).toContain("35%");
    expect(screen.getByText(/סך הפתוחות לא זמין/)).toBeTruthy();
  });
  it("keeps the previous snapshot readable without assistant actions", () => {
    render(<DashboardBrief selected="production" setSelected={vi.fn()} data={data} stale />);
    expect(screen.getByRole("heading").textContent).toContain("17 הזמנות באיחור");
    const chart = screen.getByRole("button", { name: "גרף שלבים" });
    expect(screen.getAllByRole("button")).toEqual([chart]);
    expect(chart.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(chart);
    expect(chart.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getAllByRole("button")).toEqual([chart]);
    expect(open).not.toHaveBeenCalled();
    expect(ask).not.toHaveBeenCalled();
    expect(screen.getByRole("link").getAttribute("href")).toBe("#production");
  });
  it("offers no delay query when there are no orders", () => {
    render(<DashboardBrief selected="production" setSelected={vi.fn()} data={normalizeDashboard({}, data.range)} />);
    expect(screen.getByText("אין הזמנות פתוחות")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /איחורים לפי שלב/ })).toBeNull();
  });
  it("uses the same stage selector in the dashboard and chat and waits for confirmation", () => {
    const snapshot = {...data, orders: {...data.orders, stages: [
      ...data.orders.stages, {...data.orders.stages[0], label: "כריכה", late: 4, code: "9"},
    ]}};
    render(<DashboardBrief selected="production" setSelected={vi.fn()} data={snapshot} />);
    fireEvent.click(screen.getByRole("button", { name: "איחורים לפי שלב" }));
    const binding = screen.getByRole("button", { name: "בחירת כריכה לפירוט" });
    fireEvent.click(binding);
    expect(binding.getAttribute("aria-pressed")).toBe("true");
    expect(ask).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "כריכה · בדיקת 4 הזמנות" }));
    expect(ask).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({prompt: expect.stringContaining("בשלב כריכה")}));
  });
  it("cannot accidentally request every stage if refresh removed the selected stage", () => {
    const { rerender } = render(<DashboardBrief selected="production" setSelected={vi.fn()} data={data} />);
    fireEvent.click(screen.getByRole("button", { name: "איחורים לפי שלב" }));
    fireEvent.click(screen.getByRole("button", { name: "בחירת דפוס לפירוט" }));
    rerender(<DashboardBrief selected="production" setSelected={vi.fn()} data={{...data,orders:{...data.orders, stages: []}}} />);
    expect(screen.getByRole("button", { name: "נדרשת בחירה" }).hasAttribute("disabled")).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", {name:/כל השלבים/}));
    fireEvent.click(screen.getByRole("button", {name:"בדיקת 17 הזמנות"}));
    expect(ask).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({prompt: expect.stringContaining("בכל השלבים")}));
  });
  it("moves RTL keyboard focus and carries the selected comparison into a draft only on request", () => {
    render(<Brief />);
    fireEvent.keyDown(screen.getByRole("radio", { name: "ייצור" }), { key: "ArrowLeft" });
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: "הכנסות" }));
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /ניתוח ההכנסות/ }));
    expect(open).toHaveBeenCalledWith({ prefill: expect.stringMatching(/1\.12\.2026.*23\.11\.2026/) });
  });
  it("selects a chart row locally, then asks only for that category on explicit confirmation", () => {
    const ask = vi.fn();
    render(<BarList chart={chart} onAsk={ask} />);
    const binding = screen.getByRole("button", { name: /בחירת כריכה/ });
    fireEvent.click(binding);
    expect(binding.getAttribute("aria-pressed")).toBe("true");
    expect(ask).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /כריכה · בדיקת 4 רשומות/ }));
    expect(ask).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ prompt: expect.stringContaining("כריכה") }));
  });
  it("does not offer category drill-down without an action handler or for time series", () => {
    const { rerender } = render(<BarList chart={chart} />);
    expect(screen.queryByRole("button")).toBeNull();
    rerender(<BarList chart={{ ...chart, xType: "time" }} onAsk={vi.fn()} />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("Dashboard load states", () => {
  it("renders a single retry action on failure instead of repeating the error for every chart", () => {
    const retry = vi.fn();
    source.mockReturnValue({ data: null, loading: false, error: true, retry });
    render(<DashboardPage />);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "נסה שוב" }));
    expect(retry).toHaveBeenCalledOnce();
  });
  it("hides a cached dashboard after the source denied access", () => {
    source.mockReturnValue({ data, loading: false, error: true, forbidden: true });
    render(<DashboardPage />);
    expect(screen.getByRole("alert").textContent).toContain("אין הרשאה");
    expect(screen.queryByText(/הזמנות באיחור/)).toBeNull();
    expect(screen.queryByRole("button", { name: "נסה שוב" })).toBeNull();
  });
  it("keeps empty data distinct from loading and failure", () => {
    source.mockReturnValue({ data: null, loading: true, error: false });
    const { rerender } = render(<DashboardPage />);
    expect(screen.getByText("טוען נתונים…")).toBeTruthy();
    expect(screen.queryByText("אין הזמנות פתוחות")).toBeNull();
    source.mockReturnValue({ data: normalizeDashboard({}, dashboardRange("month", israelToday())), loading: false, error: false });
    rerender(<DashboardPage />);
    expect(screen.getByText("אין משימות דחופות בלוח היום.")).toBeTruthy();
    expect(screen.getByText("אין הזמנות פתוחות")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "איחורים לפי שלב" })).toBeNull();
  });
});

describe("Shop-floor drilldown", () => {
  const job = (id: string, due_date: string) => ({
    job: { id, job_number: id, customer_name: "לקוח בדיקה", due_date }, activeSessionCount: 0, jobItems: [],
  });
  const payload = { fetchedAt: "2026-12-23T09:05:00Z", jobs: [
    job("a", "2026-12-22"), job("b", "2026-12-17"), job("c", "2026-12-23"),
    job("d", "2026-12-21"), job("e", "2026-12-18"), job("f","2026-12-24"),
  ] };
  it("links to the three oldest overdue jobs and separates today's deliveries", () => {
    source.mockReturnValue({ data: payload });
    const { rerender } = render(<FloorExceptions today="2026-12-23" late summaryCount={4}/>);
    expect(screen.getAllByRole("link").map(link => link.getAttribute("href"))).toEqual(
      ["b", "e", "d"].map(id => "/admin/jobs?job=" + id));
    rerender(<FloorExceptions today="2026-12-23" late={false} summaryCount={1}/>);
    expect(screen.getByRole("link").getAttribute("href")).toBe("/admin/jobs?job=c");
  });
  it("never displays cached customer records on a denied or failed read, and distinguishes empty results", () => {
    const view = () => <FloorExceptions today="2026-12-23" late summaryCount={4}/>;
    source.mockReturnValue({ data: payload, forbidden: true });
    const { rerender } = render(view());
    expect(screen.getByText(/אין הרשאה לפירוט/)).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    const retry = vi.fn();
    source.mockReturnValue({ data: payload, error: true, retry });
    rerender(view());
    expect(screen.queryByRole("link")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "ניסיון נוסף" }));
    expect(retry).toHaveBeenCalledOnce();
    source.mockReturnValue({ data: { ...payload, jobs: [] } });
    rerender(view());
    expect(screen.getByText("אין עבודות מתאימות כרגע")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("הסיכום עודכן בנפרד");
  });
});
