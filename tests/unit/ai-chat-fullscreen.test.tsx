// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AssistantChat } from "@/components/ai/assistant-chat";
beforeEach(() => {
  window.matchMedia = vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia;
  HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);
const base = { title: "Gestelit AI", screen: "רכש", context: {}, prompts: [] };

describe("AI chat full screen and screen-context copy (R5)", () => {
  it("toggles a true full-screen panel on desktop and Escape leaves full screen first", async () => {
    render(<AssistantChat {...base} request={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "פתיחת עוזר AI" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog.className).toContain("sm:w-[460px]");
    fireEvent.click(screen.getByRole("button", { name: "מסך מלא" }));
    expect(dialog.className).toContain("fixed inset-0");
    expect(dialog.className).not.toContain("sm:w-[460px]");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(screen.getByRole("button", { name: "יציאה ממסך מלא" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.getByRole("dialog").className).toContain("sm:w-[460px]");
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("says the screen is only a hint", () => {
    render(<AssistantChat {...base} embedded request={vi.fn()} />);
    expect(screen.getByText(/המסך הוא רמז בלבד; שאלה כללית מכסה את כל הנתונים/)).toBeTruthy();
    expect(screen.queryByText(/המסך והמסננים הנוכחיים מצורפים לשאלה/)).toBeNull();
  });
  it("shows Hebrew source labels with the technical name only as a tooltip (G8)", async () => {
    const request = vi.fn().mockResolvedValue({ answer: "תשובה", sources: ["mart_procurement_invoice_lines"], evidence: [{ label: "שורות שנבדקו", source: "procurement_data_check" }] });
    render(<AssistantChat {...base} embedded request={request} />);
    fireEvent.change(screen.getByRole("textbox", { name: "הודעה לעוזר" }), { target: { value: "שאלה" } });
    fireEvent.click(screen.getByRole("button", { name: "שליחת הודעה" }));
    await waitFor(() => expect(screen.getByText("שורות חשבוניות ספק (BINA)")).toBeTruthy());
    expect(screen.getByText("שורות חשבוניות ספק (BINA)").getAttribute("title")).toBe("mart_procurement_invoice_lines");
    expect(screen.getByText("בדיקת נתוני רכש").getAttribute("title")).toBe("procurement_data_check");
    expect(screen.getByRole("log").textContent).not.toContain("mart_procurement_invoice_lines");
  });
});
