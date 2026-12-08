// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { buildGraph, type MemoryPageIndex } from "@/lib/ai/memory/core";
import { layoutGraph } from "@/app/account/memory/_components/memory-graph";

vi.mock("@/contexts/PortalContext", () => ({ PortalGate: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

import AccountMemoryPage from "@/app/account/memory/page";

const index = (over: Partial<MemoryPageIndex> & { id: string; title: string; slug: string }): MemoryPageIndex => ({
  kind: "topic",
  pinned: false,
  ref: null,
  aliases: [],
  links: [],
  link_slugs: [],
  created_at: "2026-12-09T08:00:00Z",
  updated_at: "2026-12-09T08:00:00Z",
  ...over,
});
const pages = [
  index({ id: "p1", title: "עליי", slug: "עליי", kind: "about_me", pinned: true, links: ["ייבוא נייר"], link_slugs: ["ייבוא-נייר"] }),
  index({ id: "p2", title: "ייבוא נייר", slug: "ייבוא-נייר", kind: "rule", links: ["נוי נייר"], link_slugs: ["נוי-נייר"] }),
];
const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });
    if (url === "/api/account/memory" && (!init?.method || init.method === "GET")) return json({ pages, graph: buildGraph(pages) });
    if (url === "/api/account/memory/p2" && !init?.method)
      return json({
        page: { ...pages[1], user_id: "u", body: "- 09.12.2026: לכל ייבוא 4% ועוד 2,600 ש\"ח לכל 25 טון, דרך [[נוי נייר]]" },
        links: [{ title: "נוי נייר", slug: "נוי-נייר", exists: false }],
        backlinks: [{ id: "p1", title: "עליי", kind: "about_me" }],
      });
    if (url === "/api/account/memory" && init?.method === "DELETE") return json({ pages: 2 });
    return json({ error: "MEMORY_UNAVAILABLE" }, 503);
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("my memory screen", () => {
  it("lists pages by kind, opens a page with dated bullets, links and backlinks", async () => {
    render(<AccountMemoryPage />);
    const nav = await screen.findByRole("navigation", { name: "דפי הזיכרון" });
    await waitFor(() => expect(within(nav).getByText("ייבוא נייר")).toBeTruthy());
    expect(within(nav).getByRole("heading", { name: /כללים/ })).toBeTruthy();
    fireEvent.click(within(nav).getByText("ייבוא נייר"));
    expect(await screen.findByRole("heading", { name: "ייבוא נייר" })).toBeTruthy();
    expect(screen.getByText("09.12.2026")).toBeTruthy();
    expect(screen.getByRole("button", { name: /נוי נייר · טרם נכתב/ })).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "דפים שמקשרים לכאן" })).getByText("עליי")).toBeTruthy();
    // a link to a page not written yet offers to create it
    fireEvent.click(screen.getAllByRole("button", { name: "נוי נייר" })[0]);
    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect((screen.getByLabelText("שם הדף") as HTMLInputElement).value).toBe("נוי נייר");
  });

  it("wipes everything only after confirmation and shows no technical names", async () => {
    render(<AccountMemoryPage />);
    await screen.findByText("ייבוא נייר");
    expect(document.body.textContent).not.toMatch(/\b(ai_memory|memory_|null|undefined|NaN)\b/);
    fireEvent.click(screen.getByRole("button", { name: "מחיקת כל הזיכרון" }));
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
    fireEvent.click(await screen.findByRole("button", { name: "מחיקת הכל" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => url === "/api/account/memory" && init?.method === "DELETE" && init.body === JSON.stringify({ confirm: "wipe" }))).toBe(true));
  });

  it("draws the graph inside the frame, ghosts included", () => {
    const graph = buildGraph(pages);
    const { points } = layoutGraph(graph);
    expect(points).toHaveLength(3);
    points.forEach((point) => {
      expect(point.x).toBeGreaterThanOrEqual(40);
      expect(point.x).toBeLessThanOrEqual(760);
      expect(point.y).toBeGreaterThanOrEqual(16);
      expect(point.y).toBeLessThanOrEqual(496);
    });
  });
});
