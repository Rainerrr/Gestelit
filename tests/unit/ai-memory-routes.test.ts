import { beforeEach, describe, expect, it, vi } from "vitest";
import { createInMemoryMemoryStore } from "@/lib/ai/memory/store";

const HILA = "11111111-1111-4111-8111-111111111111";
const YUVAL = "22222222-2222-4222-8222-222222222222";
const state = vi.hoisted(() => ({ user: null as null | { id: string }, store: null as unknown }));

vi.mock("@/lib/auth/portal-session", async () => {
  const actual = await vi.importActual<typeof import("@/lib/auth/portal-session")>("@/lib/auth/portal-session");
  return { ...actual, getPortalSessionUser: async () => state.user };
});
vi.mock("@/lib/ai/memory/service", async () => {
  const actual = await vi.importActual<typeof import("@/lib/ai/memory/service")>("@/lib/ai/memory/service");
  return { ...actual, getMemoryService: async () => actual.createMemoryService(state.store as ReturnType<typeof createInMemoryMemoryStore>) };
});

import { DELETE as wipe, GET as list, POST as create } from "@/app/api/account/memory/route";
import { DELETE as removePage, GET as readPage, PATCH as editPage } from "@/app/api/account/memory/[id]/route";

const req = (method: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost:3000/api/account/memory", {
    method,
    headers: { host: "localhost:3000", "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  state.user = { id: HILA };
  state.store = createInMemoryMemoryStore();
});

describe("memory routes", () => {
  it("require a signed-in user and same-origin writes", async () => {
    state.user = null;
    expect((await list(req("GET"))).status).toBe(401);
    state.user = { id: HILA };
    expect((await create(req("POST", { title: "עליי" }, { origin: "https://evil.example" }))).status).toBe(403);
  });

  it("create, read, edit and delete only the session user's pages, whatever the body says", async () => {
    const made = await create(req("POST", { title: "עליי", body: "תשובות קצרות [[נוי נייר]]", user_id: YUVAL }));
    expect(made.status).toBe(201);
    const { page } = await made.json();
    const store = state.store as ReturnType<typeof createInMemoryMemoryStore>;
    expect(store.rows.get(page.id)?.user_id).toBe(HILA);
    expect(store.events.at(-1)).toMatchObject({ source: "ui", action: "create" });
    const again = await (await create(req("POST", { title: "עליי", body: "אחר" }))).json();
    expect(again).toMatchObject({ existing: true, page: { body: "תשובות קצרות [[נוי נייר]]" } });
    const index = await (await list(req("GET"))).json();
    expect(index.pages).toHaveLength(1);
    expect(index.graph.nodes.map((n: { kind: string }) => n.kind)).toEqual(["about_me", "ghost"]);
    expect((await readPage(req("GET"), params(page.id))).status).toBe(200);
    state.user = { id: YUVAL };
    expect((await readPage(req("GET"), params(page.id))).status).toBe(404);
    expect((await editPage(req("PATCH", { body: "x" }), params(page.id))).status).toBe(404);
    expect((await removePage(req("DELETE"), params(page.id))).status).toBe(404);
    state.user = { id: HILA };
    const edited = await (await editPage(req("PATCH", { body: "ארוכות" }), params(page.id))).json();
    expect(edited.page.body).toBe("ארוכות");
    expect((await removePage(req("DELETE"), params(page.id))).status).toBe(200);
  });

  it("wipe needs an explicit confirmation", async () => {
    await create(req("POST", { title: "עליי" }));
    expect((await wipe(req("DELETE", {}))).status).toBe(400);
    expect(await (await wipe(req("DELETE", { confirm: "wipe" }))).json()).toEqual({ pages: 1 });
  });

  it("refuse secrets with a clear code", async () => {
    const res = await create(req("POST", { title: "בינה", body: "password: hunter2" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "MEMORY_SECRET_REFUSED" });
  });
});
