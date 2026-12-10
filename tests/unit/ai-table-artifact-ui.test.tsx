// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { AiTableArtifactView, formatAiCell } from "@/components/ai/table-artifact";
import { AssistantAnswerView } from "@/components/ai/assistant-answer";
import type { AiTableArtifact } from "@/lib/ai/tables/types";

beforeEach(() => {
  window.matchMedia = vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia;
  HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

const table: AiTableArtifact = {
  id: "22222222-2222-4222-8222-222222222222",
  title: "רכש למינציה · 1 בינואר 2026 עד 9 בדצמבר 2026",
  columns: [
    { key: "invoice_at", label: "תאריך חשבונית", type: "date" },
    { key: "finish", label: "גימור", derived: true },
    { key: "quantity", label: "כמות", type: "number" },
  ],
  previewRows: [{ invoice_at: "2026-02-10", finish: "מט", quantity: 12500.5 }, { invoice_at: null, finish: null, quantity: null }],
  totalRows: 120,
  downloadUrl: "/api/admin/ai/tables/22222222-2222-4222-8222-222222222222?format=xlsx",
  expiresAt: "2026-12-10T10:00:00Z",
};

describe("AI table artifact", () => {
  it("renders a compact preview with derived markers and an Excel download link", () => {
    render(<AiTableArtifactView table={table} now={Date.parse("2026-12-09T12:00:00Z")} />);
    const link = screen.getByRole("link", { name: "הורדה ל-Excel" });
    expect(link.getAttribute("href")).toBe(table.downloadUrl);
    expect(link.hasAttribute("download")).toBe(true);
    const grid = screen.getByRole("table");
    expect(within(grid).getByText("גימור *")).toBeTruthy();
    expect(within(grid).getByText("10.2.2026")).toBeTruthy();
    expect(screen.getByText("מוצגות 2 מתוך 120 · הקובץ כולל את כולן")).toBeTruthy();
    // Admin tables open full-width (P7 page); the filled Excel button is the only filled button.
    expect(screen.getByRole("link", { name: "⤢ פתיחה כטבלה" }).getAttribute("href")).toBe(`/admin/ask/table/${table.id}`);
  });
  it("keeps the download for a table from an older conversation (links no longer expire, §8 ai-experience)", () => {
    render(<AiTableArtifactView table={table} now={Date.parse("2026-12-11T00:00:00Z")} />);
    expect(screen.getByRole("link", { name: "הורדה ל-Excel" }).getAttribute("href")).toBe(table.downloadUrl);
    expect(screen.queryByText(/הקישור פג/)).toBeNull();
  });
  it("formats missing values as a dash, never as 0", () => {
    expect(formatAiCell({ type: "number" }, null)).toBe("—");
    expect(formatAiCell({ type: "number" }, 0)).toBe("0");
  });
  it("renders the table before the prose of an answer (rows first, A3)", () => {
    const { container } = render(<AssistantAnswerView answer={{ answer: "בניתי טבלה של רכש למינציה", tables: [{ ...table, expiresAt: undefined }] }} />);
    expect(screen.getByRole("link", { name: "הורדה ל-Excel" })).toBeTruthy();
    const html = container.innerHTML;
    expect(html.indexOf("<table")).toBeLessThan(html.indexOf("בניתי טבלה"));
  });
  it("shows the headline first and the follow-ups as chips when the new contract is present", () => {
    const ask = vi.fn();
    const { container } = render(<AssistantAnswerView answer={{ answer: "", headline: "12 שורות · 36,440 ₪", followups: ["לפי ספק"] }} onAsk={ask} />);
    expect(container.querySelector("p")?.textContent).toBe("12 שורות · 36,440 ₪");
    fireEvent.click(screen.getByRole("button", { name: /לפי ספק/ }));
    expect(ask).toHaveBeenCalledWith({ prompt: "לפי ספק", label: "לפי ספק" });
  });
});
