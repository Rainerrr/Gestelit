// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { flattenMemory, flattenMemoryPage, removeMemoryLine, replaceMemoryLine } from "@/lib/ai/memory/flat";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("next/navigation", () => ({ usePathname: () => "/account/memory", useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/kit/page/page-header", () => ({
  PageHeader: ({ title, overflow }: { title: string; overflow?: Array<{ label: string; onSelect?: () => void }> }) => (
    <header>
      <h1>{title}</h1>
      {overflow?.map((item) => <button key={item.label} type="button" onClick={item.onSelect}>{item.label}</button>)}
    </header>
  ),
}));

import AccountMemoryPage from "@/app/account/memory/page";

const pages = [
  { id: "p1", title: "עליי", kind: "about_me", body: "- 09.12.2026: אני מנהלת רכש" },
  { id: "p2", title: "ייבוא נייר", kind: "rule", body: "- 08.12.2026: לכל ייבוא 4% ועוד 2,600 ש\"ח לכל 25 טון, דרך [[נוי נייר]]\n- 09.12.2026: תמיד שורת סיכום" },
  { id: "p3", title: "גטר", kind: "supplier", body: "ספק למינציה" },
];
const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });
    if (url === "/api/account/memory" && (!init?.method || init.method === "GET")) return json({ pages: pages.map((page) => ({ id: page.id, title: page.title, kind: page.kind })) });
    const match = /^\/api\/account\/memory\/(p\d)$/.exec(url);
    if (match && !init?.method) return json({ page: pages.find((page) => page.id === match[1]) });
    if (match && init?.method === "PATCH") return json({ page: { id: match[1] } });
    if (match && init?.method === "DELETE") return json({ removed: true });
    if (url === "/api/account/memory" && init?.method === "DELETE") return json({ pages: 3 });
    return json({ error: "MEMORY_UNAVAILABLE" }, 503);
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("flat memory model", () => {
  it("flattens pages into dated lines, grouped עליי · העדפות טבלה · מונחים, links read as names", () => {
    const items = flattenMemory(pages as never);
    expect(items.map((item) => item.group)).toEqual(["about", "prefs", "prefs", "terms"]);
    expect(items[1]).toMatchObject({ text: "תמיד שורת סיכום", savedOn: "09.12.2026" });
    expect(items[2].text).toContain("דרך נוי נייר");
    expect(flattenMemoryPage({ id: "x", title: "x", kind: "topic", body: "# כותרת\n\n…" })).toEqual([]);
  });
  it("edits and removes one line, keeping its date", () => {
    const body = pages[1].body;
    expect(replaceMemoryLine(body, 1, "  תמיד  שורת סיכום ומיון לפי ספק ")).toBe(`${body.split("\n")[0]}\n- 09.12.2026: תמיד שורת סיכום ומיון לפי ספק`);
    expect(removeMemoryLine(body, 0)).toBe("- 09.12.2026: תמיד שורת סיכום");
    expect(() => replaceMemoryLine(body, 5, "x")).toThrow("MEMORY_LINE_NOT_FOUND");
  });
});

describe("my memory screen (flat list)", () => {
  it("lists every remembered line by group with its date, no map and no technical names", async () => {
    render(<AccountMemoryPage />);
    expect(screen.getByRole("heading", { name: "מה העוזר זוכר" })).toBeTruthy();
    const prefs = await screen.findByRole("region", { name: "העדפות טבלה" });
    expect(within(prefs).getByText("תמיד שורת סיכום")).toBeTruthy();
    expect(within(prefs).getAllByText("9.12.2026").length).toBeGreaterThan(0);
    expect(screen.getByRole("region", { name: "עליי" })).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "מונחים" })).getByText(/גטר/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\[\[|\b(ai_memory|memory_|null|undefined|NaN)\b/);
    expect(document.querySelector("svg circle")).toBeNull();
  });

  it("edits a line through the page body and deletes only after confirming", async () => {
    render(<AccountMemoryPage />);
    const prefs = await screen.findByRole("region", { name: "העדפות טבלה" });
    const row = within(prefs).getByText("תמיד שורת סיכום").closest("li")!;
    fireEvent.click(within(row).getByRole("button", { name: "עריכה" }));
    fireEvent.change(screen.getByLabelText("עריכת הפריט"), { target: { value: "תמיד שורת סיכום לכל טבלה" } });
    fireEvent.click(screen.getByRole("button", { name: "שמירה" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => url === "/api/account/memory/p2" && init?.method === "PATCH" && String(init.body).includes("09.12.2026: תמיד שורת סיכום לכל טבלה"))).toBe(true));

    const about = screen.getByRole("region", { name: "עליי" });
    fireEvent.click(within(about).getByRole("button", { name: "מחיקה" }));
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
    fireEvent.click(within(about).getByRole("button", { name: "מחיקה" }));
    // The only line of "עליי": the page is removed.
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => url === "/api/account/memory/p1" && init?.method === "DELETE")).toBe(true));
  });

  it("shows the empty line when nothing was saved, and an inline error with retry", async () => {
    fetchMock.mockImplementationOnce(async () => ({ ok: true, status: 200, json: async () => ({ pages: [] }) }));
    render(<AccountMemoryPage />);
    expect(await screen.findByText(/העוזר עוד לא שמר דבר/)).toBeTruthy();
    cleanup();
    fetchMock.mockImplementationOnce(async () => ({ ok: false, status: 503, json: async () => ({}) }));
    render(<AccountMemoryPage />);
    expect(await screen.findByText("לא הצלחנו לטעון.")).toBeTruthy();
  });
});
