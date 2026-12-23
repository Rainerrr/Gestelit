// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ExportCard, filenameFromDisposition } from "@/components/ai/export-card";
import { ChartArtifactView } from "@/components/ai/viz/chart-artifact";
import { AssistantAnswerView, EXCEL_OFFER } from "@/components/ai/assistant-answer";
import { ErrorCard, LONG_RUNNING_S, ThinkingIndicator, Welcome } from "@/components/ai/assistant-states";
import { AssistantLauncher } from "@/components/ai/assistant-launcher";
import { formatChartValue, shortTimeLabel } from "@/components/ai/viz/format";
import type { AiChartArtifact } from "@/lib/ai/charts/types";
import type { AiTableArtifact } from "@/lib/ai/tables/types";

beforeEach(() => {
  window.matchMedia = vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia;
  HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const ID = "33333333-3333-4333-8333-333333333333";
const base: Omit<AiChartArtifact, "type" | "points" | "series"> = {
  id: ID,
  title: "שיחות לפי נציג · 4–10 בדצמבר 2026",
  xLabel: "נציג",
  xType: "category",
  unit: "count",
  downloadUrl: `/api/sales/ai/tables/${ID}?format=xlsx`,
  filename: "שיחות לפי נציג 4–10.12.2026.xlsx",
  rows: 3,
  columns: 2,
  generatedAt: "2026-12-10T10:00:00Z",
};
const table: AiTableArtifact = {
  id: "44444444-4444-4444-8444-444444444444",
  title: "פעילות לפי נציג",
  columns: [{ key: "rep", label: "נציג" }, { key: "calls", label: "שיחות", type: "integer" }],
  previewRows: [{ rep: "רוני כהן", calls: 19 }, { rep: "דנה אברהם", calls: 2 }],
  totalRows: 2,
  downloadUrl: "/api/sales/ai/tables/44444444-4444-4444-8444-444444444444?format=xlsx",
};

describe("Excel export card", () => {
  it("shows the Excel mark, the Hebrew file name, rows × columns and one download link", () => {
    render(<ExportCard href={base.downloadUrl} filename={base.filename} rows={12} columns={3} note="נתוני הגרף" />);
    const link = screen.getByRole("link", { name: "הורדה ל-Excel" });
    expect(link.getAttribute("href")).toBe(base.downloadUrl);
    expect(link.textContent).toContain("הורדה לאקסל");
    expect(screen.getByText(/12 שורות × 3 עמודות/)).toBeTruthy();
    expect(document.body.textContent).toContain("4–10.12.2026.xlsx");
  });

  it("downloads with progress and then says it is done, with the server's file name", async () => {
    const body = new Uint8Array([1, 2, 3, 4]);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status: 200, headers: { "content-length": "4", "content-disposition": `attachment; filename="gestelit.xlsx"; filename*=UTF-8''${encodeURIComponent("שם מהשרת.xlsx")}` } })));
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    render(<ExportCard href={base.downloadUrl} filename={base.filename} rows={1} columns={2} />);
    fireEvent.click(screen.getByRole("link", { name: "הורדה ל-Excel" }));
    await waitFor(() => expect(screen.getByRole("link", { name: "הורדה ל-Excel" }).textContent).toContain("הורד"));
    expect(document.body.textContent).toContain("שם מהשרת.xlsx");
    expect(click).toHaveBeenCalled();
  });

  it("offers a retry when the download fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 500 })));
    render(<ExportCard href={base.downloadUrl} filename={base.filename} rows={1} columns={2} />);
    fireEvent.click(screen.getByRole("link", { name: "הורדה ל-Excel" }));
    await waitFor(() => expect(screen.getByText("לא הורד · נסו שוב")).toBeTruthy());
  });

  it("reads the Hebrew name from Content-Disposition", () => {
    expect(filenameFromDisposition(`attachment; filename="a.xlsx"; filename*=UTF-8''${encodeURIComponent("רכש למינציה.xlsx")}`)).toBe("רכש למינציה.xlsx");
    expect(filenameFromDisposition('attachment; filename="plain.xlsx"')).toBe("plain.xlsx");
    expect(filenameFromDisposition(null)).toBeNull();
  });
});

describe("chart artifacts", () => {
  it("draws a ranked bar list with formatted values and an export of exactly its data", () => {
    const chart: AiChartArtifact = { ...base, type: "bar_list", series: [{ key: "s0", label: "שיחות" }], points: [{ x: "רוני כהן", values: [19] }, { x: "דנה אברהם", values: [2] }, { x: "אחר", values: [2] }] };
    render(<ChartArtifactView chart={chart} />);
    const list = screen.getByRole("list", { name: chart.title });
    expect(within(list).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["רוני כהן19", "דנה אברהם2", "אחר2"]);
    expect(screen.getByRole("link", { name: "הורדה ל-Excel" }).getAttribute("href")).toBe(chart.downloadUrl);
  });

  it("switches to the source table in place (one artifact, not a chart and a table)", () => {
    const chart: AiChartArtifact = { ...base, type: "bar_list", series: [{ key: "s0", label: "שיחות" }], points: [{ x: "רוני כהן", values: [19] }], sourceTableId: table.id };
    render(<AssistantAnswerView answer={{ answer: "", headline: "23 שיחות השבוע", charts: [chart], tables: [table] }} />);
    expect(screen.queryByRole("table")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "טבלה" }));
    expect(screen.getByRole("table")).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "הורדה ל-Excel" })[0].getAttribute("href")).toBe(table.downloadUrl);
  });

  it("renders KPI cards with the server's change and a heat-shaded pivot with totals", () => {
    const kpi: AiChartArtifact = { ...base, type: "kpi", unit: "money", series: [], points: [], kpis: [{ label: "החודש", value: 31953, unit: "money", compareValue: 72724, compareLabel: "חודש שעבר", deltaPct: -56.1 }] };
    const { unmount } = render(<ChartArtifactView chart={kpi} />);
    expect(document.body.textContent).toContain("−56%");
    expect(document.body.textContent).toContain("מול חודש שעבר");
    unmount();
    const pivot: AiChartArtifact = { ...base, type: "pivot", unit: "count", series: [], points: [], pivot: { rowLabel: "נציג", colLabel: "סוג", rows: ["רוני", "דנה"], cols: ["שיחה", "פגישה"], cells: [[19, 4], [2, null]] } };
    render(<ChartArtifactView chart={pivot} />);
    const grid = screen.getByRole("table");
    expect(within(grid).getByText("23")).toBeTruthy();
    const hot = within(grid).getByText("19").closest("td") as HTMLElement;
    expect(hot.style.background).toContain("--chart-2");
  });

  it("formats chart values through display.ts and shortens time ticks", () => {
    expect(formatChartValue(12400, "money")).toBe("12,400 ₪");
    expect(formatChartValue(213000, "money", "ILS", { compact: true })).toBe("213 אלף ₪");
    expect(formatChartValue(null, "count")).toBe("—");
    expect(shortTimeLabel("מרץ 2026")).toBe("מרץ 26");
    expect(shortTimeLabel("ספטמבר 2026")).toBe("ספט׳ 26");
    expect(shortTimeLabel("3.12.2026")).toBe("3.12");
  });
});

describe("answer-first layout", () => {
  it("puts the chart before the notes, and offers Excel when a figure answer has no table", () => {
    const ask = vi.fn();
    const chart: AiChartArtifact = { ...base, type: "bar_list", series: [{ key: "s0", label: "שיחות" }], points: [{ x: "רוני כהן", values: [19] }] };
    const { container, unmount } = render(<AssistantAnswerView answer={{ answer: "", headline: "23 שיחות השבוע", notes: ["רוני מובילה"], charts: [chart] }} onAsk={ask} />);
    const html = container.innerHTML;
    expect(html.indexOf("data-chart-type")).toBeLessThan(html.indexOf("רוני מובילה"));
    unmount();
    render(<AssistantAnswerView answer={{ answer: "", headline: "מכירות החודש: 31,953 ₪" }} question="מכירות החודש" onAsk={ask} />);
    fireEvent.click(screen.getByRole("button", { name: new RegExp(EXCEL_OFFER.replace("?", "\\?")) }));
    expect(ask).toHaveBeenCalledWith({ prompt: "כן, תן לי את זה כטבלה לאקסל: מכירות החודש", label: EXCEL_OFFER });
  });

  it("drops notes that only describe the chart", () => {
    const chart: AiChartArtifact = { ...base, type: "bar_list", series: [{ key: "s0", label: "שיחות" }], points: [{ x: "רוני כהן", values: [19] }] };
    render(<AssistantAnswerView answer={{ answer: "", headline: "23 שיחות", notes: ["הגרף מציג 10 חודשים.", "ב-9 בדצמבר הכי עמוס"], charts: [chart] }} />);
    expect(document.body.textContent).not.toContain("הגרף מציג");
    expect(document.body.textContent).toContain("ב-9 בדצמבר הכי עמוס");
  });
});

describe("states", () => {
  it("welcomes with at most three questions and the page suggestion first", () => {
    const pick = vi.fn();
    const suggestion = vi.fn();
    render(<Welcome greeting="שלום יעל, מה תרצו לדעת?" capabilities={["א", "ב", "ג", "ד"]} examples={[{ label: "1" }, { label: "2" }, { label: "3" }, { label: "4" }]} suggestion={{ text: "4 עבודות באיחור ›", onSelect: suggestion }} onPick={pick} />);
    expect(screen.getByText("מומלץ עכשיו")).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(6);
    fireEvent.click(screen.getByRole("button", { name: /4 עבודות באיחור/ }));
    expect(suggestion).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "2" }));
    expect(pick).toHaveBeenCalledWith({ label: "2" });
  });

  it("names the running step, checks finished ones, shows a skeleton while a chart builds and a cancel when long", () => {
    vi.useFakeTimers();
    const start = Date.now();
    const cancel = vi.fn();
    render(<ThinkingIndicator startedAt={start} onCancel={cancel} stages={[{ tool: "build_purchase_table", label: "בונה טבלת רכש", done: true, rows: 62 }, { tool: "render_chart", label: "משרטט גרף" }]} />);
    // Progress dots are animated separately and hidden from assistive technology.
    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.contains(screen.getByText("משרטט גרף"))).toBe(true);
    expect(status.textContent).not.toContain("משרטט גרף…");
    expect(screen.getByText(/62 שורות/)).toBeTruthy();
    expect(document.querySelector("[data-artifact-skeleton='chart']")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "ביטול" })).toBeNull();
    act(() => {
      vi.advanceTimersByTime((LONG_RUNNING_S + 1) * 1000);
    });
    fireEvent.click(screen.getByRole("button", { name: "ביטול" }));
    expect(cancel).toHaveBeenCalled();
  });

  it("shows an error with one retry, and a stopped question calmly with המשך", () => {
    const retry = vi.fn();
    const { rerender } = render(<ErrorCard message="לא הצלחתי להשלים את הבדיקה." onRetry={retry} />);
    fireEvent.click(screen.getByRole("button", { name: /נסו שוב/ }));
    expect(retry).toHaveBeenCalled();
    rerender(<ErrorCard message="הבדיקה הופסקה." tone="stopped" retryLabel="המשך" onRetry={retry} />);
    expect(screen.getByRole("button", { name: /המשך/ })).toBeTruthy();
  });
});

describe("floating launcher", () => {
  it("opens the panel, carries one suggestion as a dot, and hides while the panel is open", () => {
    const open = vi.fn();
    const { rerender } = render(<AssistantLauncher open={false} onOpen={open} suggestion="4 עבודות באיחור. להציג למה? ›" />);
    const button = screen.getByRole("button", { name: /שאלו את הנתונים · הצעה: 4 עבודות באיחור/ });
    expect(document.querySelector("[data-suggestion-dot]")).toBeTruthy();
    fireEvent.click(button);
    expect(open).toHaveBeenCalled();
    rerender(<AssistantLauncher open onOpen={open} suggestion={null} />);
    expect(screen.queryByRole("button", { name: /שאלו את הנתונים/ })).toBeNull();
  });
});

describe("late order priority", () => {
  const chart: AiChartArtifact = {
    ...base, type: "bar_list", title: "הזמנות באיחור לפי שלב", xLabel: "שלב",
    series: [{ key: "late", label: "באיחור" }], downloadUrl: "/api/admin/ai/tables/orders",
    points: [{ x: "כריכה", values: [4] }, { x: "חיתוך", values: [8] }, { x: "דפוס", values: [2] }],
  };
  const answer = { answer: "", headline: "12 מתוך 14 ההזמנות שבאיחור בחיתוך ובכריכה",
    notes: ["התחילו בשלב עם הכי הרבה איחורים.", "יש לאמת את תאריך האספקה."], charts: [chart] };
  const question = "באיזו תחנה כדאי להתחיל?";
  it("names the unique leading stage, preserving specific evidence and caveats", () => {
    const { container } = render(<AssistantAnswerView question={question} answer={answer} onAsk={vi.fn()} />);
    expect(screen.getByRole("button", { name: "בחירת חיתוך לפירוט" }).getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector(".sheet-headline")?.textContent).toBe("הכי הרבה איחורים בשלב חיתוך, 8 מתוך 14 הזמנות");
    expect(container.textContent).toContain(answer.headline);
    expect(container.textContent).toContain(answer.notes[1]);
    expect(container.textContent).not.toContain(answer.notes[0]);
  });
  it("does not infer a priority on ties, incomplete data, a different topic or a different question", () => {
    const { container, rerender } = render(<AssistantAnswerView question="מה מצב הייצור?" answer={answer} />);
    const headline = () => container.querySelector(".sheet-headline")?.textContent;
    expect(headline()).toBe(answer.headline);
    for (const change of [
      { points: chart.points.map((point, i) => ({ ...point, values: [[6, 6, 2][i]] })) },
      { points: chart.points.slice(0, 2), rows: 2 },
      { xLabel: "לקוח" }, { note: "נתונים חלקיים" }, { downloadUrl: "/api/sales/ai/tables/orders" },
    ]) {
      rerender(<AssistantAnswerView question={question} answer={{ ...answer, charts: [{ ...chart, ...change }] }} />);
      expect(headline()).toBe(answer.headline);
    }
  });
});
