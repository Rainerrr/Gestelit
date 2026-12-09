// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { AiTableArtifactView, formatTableCell } from "@/components/ai/table-artifact";
import { AssistantChat } from "@/components/ai/assistant-chat";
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
    expect(screen.getByText("מוצגות 2 מתוך 120 שורות; הקובץ כולל את כולן.")).toBeTruthy();
  });
  it("hides the download once the stored spec expired", () => {
    render(<AiTableArtifactView table={table} now={Date.parse("2026-12-11T00:00:00Z")} />);
    expect(screen.queryByRole("link", { name: "הורדה ל-Excel" })).toBeNull();
    expect(screen.getByText(/הקישור פג/)).toBeTruthy();
  });
  it("formats missing values as a dash, never as 0", () => {
    expect(formatTableCell({ type: "number" }, null)).toBe("—");
    expect(formatTableCell({ type: "number" }, 0)).toBe("0");
  });
  it("shows tables under an assistant answer", async () => {
    const request = vi.fn(async () => ({ answer: "בניתי טבלה", tables: [{ ...table, expiresAt: undefined }] }));
    render(<AssistantChat title="עוזר" screen="רכש" context={{}} prompts={[]} embedded request={request} />);
    fireEvent.change(screen.getByRole("textbox", { name: "הודעה לעוזר" }), { target: { value: "כל הרכש של למינציה" } });
    fireEvent.click(screen.getByRole("button", { name: "שליחת הודעה" }));
    expect(await screen.findByRole("link", { name: "הורדה ל-Excel" })).toBeTruthy();
  });
});
