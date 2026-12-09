import { beforeEach, describe, expect, it, vi } from "vitest";

/** P7 gated API changes: SSE on the chat route (Q5) and owner-scoped saved questions (Q6). Fakes only. */
const mocks = vi.hoisted(() => ({ auth: vi.fn(), run: vi.fn(), db: vi.fn(), load: vi.fn() }));
vi.mock("@/lib/auth/permissions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/permissions")>()),
  requireAdminPassword: mocks.auth,
}));
vi.mock("@/lib/ai/chat-orchestrator", () => ({ runBinaAiChat: mocks.run }));
vi.mock("@/lib/ai/rate-limit", () => ({ checkInMemoryRateLimit: () => ({ allowed: true }) }));
vi.mock("@/lib/supabase/client", () => ({ createServiceSupabase: () => mocks.db() }));
vi.mock("@/lib/ai/tables/store", async (original) => ({ ...(await original<typeof import("@/lib/ai/tables/store")>()), loadTableExport: mocks.load }));

import { POST as chat } from "@/app/api/admin/ai/chat/route";
import { DELETE, GET, POST } from "@/app/api/admin/ai/saved-questions/route";

const OWNER = "11111111-1111-4111-8111-111111111111";
const OTHER = "33333333-3333-4333-8333-333333333333";
const TABLE_ID = "22222222-2222-4222-8222-222222222222";
const ROW_ID = "44444444-4444-4444-8444-444444444444";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ user: { id: OWNER, portal_role: "purchasing" } });
});

const chatRequest = (body: unknown, stream = false) =>
  new Request(`https://example.test/api/admin/ai/chat${stream ? "?stream=1" : ""}`, {
    method: "POST",
    headers: stream ? { Accept: "text/event-stream, application/json" } : {},
    body: JSON.stringify(body),
  });

async function readEvents(response: Response) {
  const text = await response.text();
  return text.split("\n\n").filter((block) => block.startsWith("event:")).map((block) => JSON.parse(block.split("\n").find((line) => line.startsWith("data:"))!.slice(5)));
}

describe("chat streaming (Q5)", () => {
  it("streams stage, table and answer events in order, label passed through", async () => {
    mocks.run.mockImplementation(async (input: { onEvent: (event: unknown) => void }) => {
      input.onEvent({ type: "stage", tool: "build_purchase_table", label: "בונה טבלת רכש" });
      input.onEvent({ type: "stage_done", tool: "build_purchase_table", rows: 12 });
      input.onEvent({ type: "table", artifact: { id: TABLE_ID } });
      return { answer: "תשובה", headline: "12 שורות" };
    });
    const response = await chat(chatRequest({ message: "רכש למינציה + אקסל", label: "רכש למינציה" }, true));
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const events = await readEvents(response);
    expect(events.map((event) => event.type)).toEqual(["stage", "stage_done", "table", "answer"]);
    expect(events[3].answer.headline).toBe("12 שורות");
    expect(mocks.run).toHaveBeenCalledWith(expect.objectContaining({ label: "רכש למינציה", identity: OWNER, role: "purchasing" }));
    // A stream is not tied to the browser connection: closing the dock does not cancel the saved answer.
    expect(mocks.run.mock.calls[0][0]).not.toHaveProperty("signal");
  });
  it("ends a failed stream with a typed error, never internals", async () => {
    mocks.run.mockRejectedValue(new Error("secret provider details"));
    const events = await readEvents(await chat(chatRequest({ message: "x" }, true)));
    expect(events).toEqual([{ type: "error", error: "AI_CHAT_FAILED" }]);
  });
  it("keeps the JSON path unchanged without ?stream=1", async () => {
    mocks.run.mockResolvedValue({ answer: "תשובה" });
    const response = await chat(chatRequest({ message: "x" }));
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await response.json()).toEqual({ answer: "תשובה" });
    expect(mocks.run.mock.calls[0][0]).toHaveProperty("signal");
  });
});

/** A tiny query builder fake: records filters, returns the queued result. */
function fakeDb(results: Array<{ data?: unknown; error?: unknown }>) {
  const calls: Array<{ table: string; ops: Array<[string, unknown[]]> }> = [];
  return {
    calls,
    client: {
      from(table: string) {
        const entry = { table, ops: [] as Array<[string, unknown[]]> };
        calls.push(entry);
        const builder: Record<string, unknown> = {};
        for (const op of ["select", "eq", "not", "like", "order", "limit", "insert", "update", "delete"]) builder[op] = (...args: unknown[]) => (entry.ops.push([op, args]), builder);
        const next = () => results.shift() ?? { data: null, error: null };
        builder.single = async () => next();
        builder.maybeSingle = async () => next();
        builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve(next()).then(resolve);
        return builder;
      },
    },
  };
}

describe("saved questions (Q6, owner-scoped)", () => {
  it("GET: own rows first (parsed), then the role's seeds; another user's rows are never returned", async () => {
    const db = fakeDb([
      { data: [{ id: "s1", title_he: "רכש", prompt_he: "p", domain: "purchasing", sort_order: 1 }, { id: "s2", title_he: "כספים", prompt_he: "p", domain: "finance", sort_order: 2 }] },
      { data: [{ id: ROW_ID, title_he: "דוח למינציה", prompt_he: "רכש למינציה", domain: `user:${OWNER}:table:${TABLE_ID}`, created_at: "2026-12-09" }, { id: "x", title_he: "זר", prompt_he: "p", domain: `user:${OTHER}` }] },
    ]);
    mocks.db.mockReturnValue(db.client);
    const body = await (await GET(new Request("https://example.test/api/admin/ai/saved-questions"))).json();
    expect(body.questions.map((row: { id: string }) => row.id)).toEqual([ROW_ID, "s1"]);
    expect(body.questions[0]).toMatchObject({ owned: true, table_id: TABLE_ID });
    expect(db.calls[1].ops).toContainEqual(["like", ["domain", `user:${OWNER}%`]]);
  });
  it("POST saves for the caller only, and a report only for a table the caller owns", async () => {
    mocks.load.mockResolvedValueOnce({ status: "not_found" });
    const post = (body: unknown) => POST(new Request("https://example.test/api/admin/ai/saved-questions", { method: "POST", body: JSON.stringify(body) }));
    expect((await post({ name: "דוח", tableId: TABLE_ID })).status).toBe(404);
    expect(mocks.load).toHaveBeenCalledWith({ id: TABLE_ID, ownerUserId: OWNER });
    expect((await post({ prompt: "x" })).status).toBe(400);
    const db = fakeDb([{ data: { id: ROW_ID, title_he: "שאלה", prompt_he: "מה קנינו?" } }]);
    mocks.db.mockReturnValue(db.client);
    const response = await post({ name: "שאלה", prompt: "מה קנינו?", ownerId: OTHER });
    expect(response.status).toBe(201);
    expect(db.calls[0].ops[0]).toEqual(["insert", [{ title_he: "שאלה", prompt_he: "מה קנינו?", domain: `user:${OWNER}`, sort_order: 0, is_active: true }]]);
  });
  it("DELETE removes only the caller's rows; seeds and other users' rows are 'not found'", async () => {
    const del = () => DELETE(new Request(`https://example.test/api/admin/ai/saved-questions?id=${ROW_ID}`, { method: "DELETE" }));
    mocks.db.mockReturnValue(fakeDb([{ data: { id: ROW_ID, domain: "purchasing" } }]).client);
    expect((await del()).status).toBe(404);
    mocks.db.mockReturnValue(fakeDb([{ data: { id: ROW_ID, domain: `user:${OTHER}` } }]).client);
    expect((await del()).status).toBe(404);
    const db = fakeDb([{ data: { id: ROW_ID, domain: `user:${OWNER}` } }, { error: null }]);
    mocks.db.mockReturnValue(db.client);
    expect((await del()).status).toBe(200);
    expect(db.calls[1].ops).toEqual([["delete", []], ["eq", ["id", ROW_ID]], ["eq", ["domain", `user:${OWNER}`]]]);
  });
  it("refuses cross-site writes", async () => {
    const response = await POST(new Request("https://example.test/api/admin/ai/saved-questions", { method: "POST", headers: { "sec-fetch-site": "cross-site" }, body: JSON.stringify({ name: "x", prompt: "y" }) }));
    expect(response.status).toBe(403);
  });
});
