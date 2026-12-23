// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const nav = vi.hoisted(() => ({ search: "", replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/purchasing",
  useRouter: () => ({ replace: nav.replace, push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(nav.search),
}));
vi.mock("@/contexts/PortalContext", () => ({
  usePortal: () => ({ user: { id: "u1", portal_role: "admin", session_version: 1, full_name: "יובל" }, loading: false, error: false }),
}));

import { AssistantDock, AssistantDockProvider, useAssistantDock } from "@/components/ai/assistant-dock";
import { useAssistantScreenContext } from "@/components/ai/use-assistant-screen-context";

const table = {
  id: "22222222-2222-4222-8222-222222222222",
  title: "רכש למינציה",
  columns: [{ key: "s", label: "ספק" }, { key: "q", label: "כמות", type: "number" as const }],
  previewRows: [{ s: "גטר", q: 12500 }],
  totalRows: 1,
  downloadUrl: "/api/admin/ai/tables/22222222-2222-4222-8222-222222222222?format=xlsx",
};

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

function Harness({ children }: { children?: React.ReactNode }) {
  return (
    <AssistantDockProvider>
      {children}
      <AssistantDock variant="docked" />
    </AssistantDockProvider>
  );
}

function AskButton() {
  const dock = useAssistantDock();
  return <button type="button" onClick={() => dock.ask({ prompt: "כל הרכש של למינציה מינואר + אקסל. אל תציג שורות", label: "רכש למינציה + אקסל" })}>chip</button>;
}

function Publish() {
  useAssistantScreenContext({ screen: "purchasing", title: "רכש", filters: { "חיפוש": "למינציה" }, counts: { rows: 23 } });
  return null;
}

beforeEach(() => {
  nav.search = "";
  nav.replace.mockReset();
  window.matchMedia = vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia;
  HTMLElement.prototype.scrollIntoView = vi.fn();
  Element.prototype.scrollTo = vi.fn() as unknown as typeof Element.prototype.scrollTo;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("✦ dock", () => {
  it("preserves a draft across expanded screen context and applies the chosen format only once", async () => {
    nav.search = "ask=1";
    const fetchMock = vi.fn(async () => json({ answer: "לפי ספק", sessionId: "s1" }));
    vi.stubGlobal("fetch", fetchMock);
    render(<Harness><Publish /></Harness>);
    const input = await screen.findByLabelText("הודעה לעוזר");
    fireEvent.change(input, { target: { value: "מה קנינו?" } });
    fireEvent.click(screen.getByRole("button", { name: "טבלה" }));
    fireEvent.click(screen.getByLabelText("הרחבת השיחה"));
    expect(screen.getByLabelText("הקשר השיחה").textContent).toContain("למינציה");
    expect(document.body.style.overflow).toBe("hidden");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByLabelText("הקשר השיחה")).toBeNull();
    expect(screen.getByDisplayValue("מה קנינו?")).toBe(input);
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText("שליחת הודעה"));
    await waitFor(() => expect(screen.getByRole("log").textContent).toContain("לפי ספק"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body)).message).toBe("מה קנינו?\nהציגו את התוצאה בטבלה.");
    expect(screen.getByRole("button", { name: "טבלה" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("opens from ?ask=1&askq= and sends the question once (the page's own ?q= is never sent)", async () => {
    nav.search = "ask=1&q=" + encodeURIComponent("למינציה") + "&askq=" + encodeURIComponent("מה באיחור?");
    const fetchMock = vi.fn(async () => json({ answer: "3 עבודות באיחור", sessionId: "s1" }));
    vi.stubGlobal("fetch", fetchMock);
    render(<Harness />);
    await waitFor(() => expect(screen.getByRole("log").textContent).toContain("3 עבודות באיחור"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/admin/ai/chat?stream=1");
    expect(JSON.parse(String(init.body))).toMatchObject({ message: "מה באיחור?" });
    // askq is removed from the URL so a refresh does not ask again; ask=1 stays.
    expect(nav.replace).toHaveBeenCalledWith("/purchasing?ask=1", { scroll: false });
  });

  it("shows the chip label, never the prompt, and renders the table before the prose", async () => {
    nav.search = "ask=1";
    vi.stubGlobal("fetch", vi.fn(async () => json({ answer: "בניתי טבלה", tables: [table] })));
    const { container } = render(<Harness><Publish /><AskButton /></Harness>);
    fireEvent.click(screen.getByRole("button", { name: "chip" }));
    await waitFor(() => expect(screen.getByRole("link", { name: "הורדה ל-Excel" })).toBeTruthy());
    expect(screen.getByRole("log").textContent).toContain("רכש למינציה + אקסל");
    expect(screen.getByRole("log").textContent).not.toContain("אל תציג");
    const html = container.innerHTML;
    expect(html.indexOf("<table")).toBeLessThan(html.indexOf("בניתי טבלה"));
  });

  it("puts the page and its filters in the header before an answer, never a slug", async () => {
    nav.search = "ask=1";
    vi.stubGlobal("fetch", vi.fn());
    render(<Harness><Publish /></Harness>);
    await waitFor(() => expect(screen.getByText("רכש · למינציה · 23 שורות")).toBeTruthy());
    expect(document.body.textContent).not.toContain("מסך ניהול");
  });

  it("reads SSE stages, renders streamed tables and the final answer", async () => {
    nav.search = "ask=1";
    const body = [
      "event: stage\ndata: {\"tool\":\"build_purchase_table\",\"label\":\"בונה טבלת רכש\"}\n\n",
      "event: stage_done\ndata: {\"tool\":\"build_purchase_table\",\"rows\":23}\n\n",
      `event: table\ndata: ${JSON.stringify({ artifact: table })}\n\n`,
      `event: answer\ndata: ${JSON.stringify({ answer: { answer: "", headline: "23 שורות · 36,440 ₪" } })}\n\n`,
    ].join("");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } })));
    render(<Harness><AskButton /></Harness>);
    fireEvent.click(screen.getByRole("button", { name: "chip" }));
    await waitFor(() => expect(screen.getByRole("log").textContent).toContain("23 שורות · 36,440 ₪"));
    // The conversation is remembered per user across mounts, so earlier answers' tables are still in the thread.
    expect(screen.getAllByRole("link", { name: "הורדה ל-Excel" }).length).toBeGreaterThan(0);
    expect(screen.getByText(/בונה טבלת רכש/)).toBeTruthy();
  });

  it("ignores a late answer after stop and keeps the session across remounts", async () => {
    nav.search = "ask=1";
    let resolveFirst!: (response: Response) => void;
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { resolveFirst = resolve; }))
      .mockImplementation(async () => json({ answer: "תשובה חדשה", sessionId: "s9" }));
    vi.stubGlobal("fetch", fetchMock);
    const ui = render(<Harness><AskButton /></Harness>);
    fireEvent.click(screen.getByRole("button", { name: "chip" }));
    fireEvent.click(await screen.findByRole("button", { name: "עצירת הבדיקה" }));
    expect(screen.getByText("הבדיקה הופסקה.")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "הודעה לעוזר" }), { target: { value: "שאלה חדשה" } });
    fireEvent.click(screen.getByRole("button", { name: "שליחת הודעה" }));
    await waitFor(() => expect(screen.getByText("תשובה חדשה")).toBeTruthy());
    await act(async () => resolveFirst(json({ answer: "תשובה ישנה שאסור להציג" })));
    expect(screen.queryByText("תשובה ישנה שאסור להציג")).toBeNull();
    ui.unmount();
    render(<Harness />);
    expect(screen.getByText("תשובה חדשה")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "הודעה לעוזר" }), { target: { value: "המשך" } });
    fireEvent.click(screen.getByRole("button", { name: "שליחת הודעה" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(JSON.parse(String((fetchMock.mock.calls[2] as unknown as [string, RequestInit])[1].body))).toMatchObject({ sessionId: "s9" });
  });

  it("shows Hebrew source labels with the technical name only as a tooltip (G8)", async () => {
    nav.search = "ask=1";
    vi.stubGlobal("fetch", vi.fn(async () => json({ answer: "תשובה", sources: ["mart_procurement_invoice_lines"] })));
    render(<Harness><AskButton /></Harness>);
    fireEvent.click(screen.getByRole("button", { name: "chip" }));
    await waitFor(() => expect(screen.getByText("תשובה")).toBeTruthy());
    const labels = screen.getAllByText("שורות חשבוניות ספק (BINA)");
    expect(labels.some((element) => element.getAttribute("title") === "mart_procurement_invoice_lines")).toBe(true);
  });
});

it("lets phone readers return to a previous result without another query", async () => {
  nav.search = "ask=1";
  const fetchMock = vi.fn()
    .mockImplementationOnce(async () => json({ answer: "", headline: "מעקב חומרי כריכה" }))
    .mockImplementationOnce(async () => json({ answer: "", headline: "מעקב משלוחי נייר" }));
  vi.stubGlobal("fetch", fetchMock);
  render(<AssistantDockProvider><AssistantDock variant="sheet" /></AssistantDockProvider>);
  const send = (question: string) => {
    fireEvent.change(screen.getByRole("textbox", { name: "הודעה לעוזר" }), { target: { value: question } });
    fireEvent.click(screen.getByRole("button", { name: "שליחת הודעה" }));
  };
  send("איזה חומר חסר?");
  await screen.findByText("מעקב חומרי כריכה");
  send("מה צריך להגיע?");
  await screen.findByText("מעקב משלוחי נייר");
  const path = screen.getByRole("button", { name: /תשובות בשיחה/ });
  fireEvent.click(path);
  expect(path.getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: /מעקב חומרי כריכה/ }));
  expect(path.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement?.textContent).toContain("מעקב חומרי כריכה");
  expect(fetchMock).toHaveBeenCalledTimes(2);
});
