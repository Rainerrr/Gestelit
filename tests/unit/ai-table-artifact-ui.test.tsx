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

describe("Sales customer links", () => {
  it("uses known references, falls back to a directory search and keeps admin links out", () => {
    render(<AiTableArtifactView table={{
      ...table, title: "לקוחות", downloadUrl: "/api/sales/ai/tables/test",
      columns: [{ key: "customer_name", label: "לקוח" }, { key: "work_order_id", label: "פק״ע" }],
      totalRows: 3, previewRows: [
        { customer_name: "תמר", client_ref: "bina:404", work_order_id: 128 },
        { customer_name: "ספר", customer_code: 831, work_order_id: 135 },
        { customer_name: "א&ב", client_ref: "../invalid", work_order_id: 136 },
      ],
    }} />);
    expect(screen.getByRole("link", { name: "תמר" }).getAttribute("href")).toBe("/sales/clients/bina%3A404");
    expect(screen.getByRole("link", { name: "ספר" }).getAttribute("href")).toBe("/sales/clients/bina%3A831");
    expect(screen.getByRole("link", { name: "א&ב" }).getAttribute("href")).toBe("/sales/clients?q=" + encodeURIComponent("א&ב"));
    expect(screen.queryByRole("link", { name: "128" })).toBeNull();
  });
});

it("only promotes a materials check for a work order in the admin result", () => {
  const ask = vi.fn();
  const answer = (id: number) => ({
    answer: "", headline: "עבודות באיחור", followups: ["האם החומרים לפק״ע " + id + " זמינים?"],
    tables: [{ ...table, columns: [{ key: "work_order_id", label: "פק״ע" }], previewRows: [{ work_order_id: 17402 }], totalRows: 1 }],
  });
  const { rerender } = render(<AssistantAnswerView answer={answer(17403)} onAsk={ask} />);
  expect(screen.queryByRole("button", { name: /בדיקת חומרים/ })).toBeNull();
  rerender(<AssistantAnswerView answer={answer(17402)} onAsk={ask} />);
  expect(ask).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "בדיקת חומרים לפק״ע 17402" }));
  expect(ask).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ prompt: expect.stringContaining("17402") }));
});

it("presents inferred inventory separately from open purchasing and uncertain stock", () => {
  const ask = vi.fn();
  const row = { work_order_id: 17402, required_item_count: 5, ready_item_count: 3, purchase_requested_item_count: 1, short_or_unknown_item_count: 1 };
  const ready = { ...table, kind: "material_readiness", totalRows: 1, previewRows: [row], columns: [{ key: "work_order_id", label: "פק״ע" }] };
  const view = (input: AiTableArtifact) => <AssistantAnswerView answer={{ answer: "", tables: [input] }} onAsk={ask} />;
  const { rerender } = render(view(ready));
  expect(screen.getByText("חסרים או ללא אימות")).toBeTruthy();
  expect(ask).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "בדיקת רכש פתוח לפק״ע 17402" }));
  expect(ask).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ prompt: expect.stringContaining("17402") }));
  expect(screen.getByText(/פריטים לבדיקה/).previousElementSibling?.textContent).toBe("2");
  rerender(view({ ...ready, previewRows: [{ ...row, ready_item_count: 4, purchase_requested_item_count: 0 }] }));
  expect(screen.queryByText(/בדיקת רכש פתוח/)).toBeNull();
  expect(screen.getByText(/פריט לבדיקה/)).toBeTruthy();
  for (const change of [
    { truncated: true }, { downloadUrl: "/api/sales/ai/tables/x" }, { totalRows: 2 },
    { previewRows: [{ ...row, ready_item_count: 6 }] }, { previewRows: [{ ...row, ready_item_count: null }] },
  ]) {
    rerender(view({ ...ready, ...change }));
    expect(screen.queryByText("חסרים או ללא אימות")).toBeNull();
    expect(screen.getByRole("table")).toBeTruthy();
  }
});

it("addresses only the internal purchasing team and requires a specific open request", () => {
  const ask = vi.fn();
  const row = { work_order_id: 17402, flow_type: "בקשת רכש", document_no: 38810, supplier_name: "א&ב", item_name: "דבק כריכה", remaining_quantity: 4 };
  const req = { ...table, kind: "analytics", totalRows: 1, previewRows: [row], columns: [{ key: "document_no", label: "מסמך" }] };
  const view = (input: AiTableArtifact) => <AssistantAnswerView answer={{ answer: "", tables: [input] }} onAsk={ask} />;
  const { rerender } = render(view(req));
  expect(screen.getByRole("link", { name: /חיפוש ספק/ }).getAttribute("href")).toBe("/purchasing/suppliers?q=" + encodeURIComponent("א&ב"));
  expect(screen.getByText("ללא יחידה")).toBeTruthy();
  fireEvent.click(screen.getByText("הכנת טיוטה לצוות הרכש"));
  const draft = screen.getByText(/שלום לצוות הרכש/).textContent;
  expect(draft).toContain("דבק כריכה בבקשה 38810, פק״ע 17402");
  expect(draft).not.toContain("היתרה בבקשה היא");
  expect(draft).not.toContain("אצלכם");
  expect(ask).not.toHaveBeenCalled();
  for (const change of [
    { truncated: true }, { downloadUrl: "/api/sales/ai/tables/x" }, { totalRows: 2 },
    { previewRows: [{ ...row, remaining_quantity: 0 }] }, { previewRows: [{ ...row, flow_type: "goods_receipt" }] },
  ]) {
    rerender(view({ ...req, ...change }));
    expect(screen.queryByText("הכנת טיוטה לצוות הרכש")).toBeNull();
    expect(screen.getByRole("table")).toBeTruthy();
  }
});
