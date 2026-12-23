// @vitest-environment jsdom
import React, { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { DashboardBrief, type Topic } from "@/app/admin/_components/dashboard/dashboard-brief";
import { BarList } from "@/components/ai/viz/bar-list";
import { dashboardRange } from "@/lib/dashboard/period";
import { normalizeDashboard } from "@/lib/dashboard/types";
import type { AiChartArtifact } from "@/lib/ai/charts/types";

const open = vi.hoisted(() => vi.fn());
vi.mock("@/components/ai/assistant-dock", () => ({ useAssistantDock: () => ({ open }) }));
afterEach(() => { cleanup(); open.mockClear(); });

const data = normalizeDashboard({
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
    fireEvent.click(screen.getByRole("button", { name: /כריכה · הצגת 4 רשומות/ }));
    expect(ask).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ prompt: expect.stringContaining("כריכה") }));
  });
  it("does not offer category drill-down without an action handler or for time series", () => {
    const { rerender } = render(<BarList chart={chart} />);
    expect(screen.queryByRole("button")).toBeNull();
    rerender(<BarList chart={{ ...chart, xType: "time" }} onAsk={vi.fn()} />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
