import { describe, expect, it, vi } from "vitest";
import {
  appendBullet,
  buildGraph,
  clip,
  formatBulletDate,
  isNamedIn,
  linkTargets,
  looksLikeSecret,
  parseLinks,
  planContext,
  renderContext,
  rewriteLinks,
  screenNames,
  searchPages,
  slugify,
  unwiki,
  type MemoryPageIndex,
} from "@/lib/ai/memory/core";
import { createInMemoryMemoryStore, type MemoryStore } from "@/lib/ai/memory/store";
import { buildMemoryContext, createMemoryService } from "@/lib/ai/memory/service";
import { runMemoryTool } from "@/lib/ai/memory/tools";
import { openMemoryTurn } from "@/lib/ai/memory/chat-hooks";

const HILA = "11111111-1111-4111-8111-111111111111";
const YUVAL = "22222222-2222-4222-8222-222222222222";
const hila = { userId: HILA, source: "chat" as const };
const yuval = { userId: YUVAL, source: "chat" as const };
const DAY = new Date("2026-12-09T10:00:00Z");

describe("links", () => {
  it("parses [[Title]] and [[Title|shown]] aliases", () => {
    expect(parseLinks("ספק [[נוי נייר]] ו-[[גטר|גטר בע״מ]] ושוב [[ נוי   נייר ]]")).toEqual([
      { target: "נוי נייר", shown: "נוי נייר" },
      { target: "גטר", shown: "גטר בע״מ" },
      { target: "נוי נייר", shown: "נוי נייר" },
    ]);
  });
  it("keeps distinct targets, never the page itself, ignores broken links", () => {
    const { links, linkSlugs } = linkTargets("[[נוי נייר]] [[נוי  נייר]] [[עליי]] [[]] [[x|y", "עליי");
    expect(links).toEqual(["נוי נייר"]);
    expect(linkSlugs).toEqual(["נוי-נייר"]);
  });
  it("reads links as plain names in answers and follows a rename", () => {
    expect(unwiki("ראה [[נוי נייר]] ו-[[גטר|הספק השני]]")).toBe("ראה נוי נייר ו-הספק השני");
    expect(rewriteLinks("[[נוי]] ו-[[נוי|הספק]]", slugify("נוי"), "נוי נייר")).toBe("[[נוי נייר|נוי]] ו-[[נוי נייר|הספק]]");
  });
});

describe("slugs", () => {
  it("keeps Hebrew, drops punctuation, quotes and nikud", () => {
    expect(slugify('דפוס כהן בע"מ')).toBe("דפוס-כהן-בעמ");
    expect(slugify("דפוס  כהן בע״מ")).toBe("דפוס-כהן-בעמ");
    expect(slugify("שָׁלוֹם")).toBe("שלום");
    expect(slugify("Matte 115 גר׳ (FSC)")).toBe("matte-115-גר-fsc");
    expect(slugify("!!!")).toBe("");
  });
});

describe("dated bullets", () => {
  it("appends '- dd.mm.yyyy: text' in Israel time and never twice", () => {
    expect(formatBulletDate(new Date("2026-12-08T22:30:00Z"))).toBe("09.12.2026");
    const first = appendBullet("עלויות ייבוא", "לייבוא: 4% שחרור ועוד 2,600 ש\"ח לכל 25 טון", DAY);
    expect(first.body).toBe("עלויות ייבוא\n- 09.12.2026: לייבוא: 4% שחרור ועוד 2,600 ש\"ח לכל 25 טון");
    const again = appendBullet(first.body, "לייבוא: 4% שחרור ועוד 2,600 ש\"ח לכל 25 טון", new Date("2026-12-20T10:00:00Z"));
    expect(again.already).toBe(true);
    expect(again.body).toBe(first.body);
    expect(() => appendBullet("", "   ")).toThrow("MEMORY_EMPTY_NOTE");
  });
});

describe("clip", () => {
  it("keeps the opening lines and the newest bullets", () => {
    const body = ["ספק נייר מרכזי", ...Array.from({ length: 40 }, (_, i) => `- 0${(i % 9) + 1}.11.2026: הערה מספר ${i}`)].join("\n");
    const out = clip(body, 200);
    expect(out.length).toBeLessThanOrEqual(200);
    expect(out.startsWith("ספק נייר מרכזי")).toBe(true);
    expect(out).toContain("הערה מספר 39");
    expect(out).not.toContain("הערה מספר 0\n");
    expect(clip("קצר", 100)).toBe("קצר");
  });
});

describe("matching names", () => {
  it("finds Hebrew names with prefixes, codes as whole tokens", () => {
    expect(isNamedIn("נוי נייר", "מה קניתי מנוי נייר השנה?")).toBe(true);
    expect(isNamedIn("נוי", "נויגרטן")).toBe(false);
    expect(isNamedIn("40213", "לקוח 40213 פתוח")).toBe(true);
    expect(isNamedIn("402", "לקוח 40213")).toBe(false);
  });
  it("collects names from the screen's selected entity and filters", () => {
    expect(screenNames({ selectedEntity: { clientRef: "40213", customerName: "דפוס כהן" }, filters: { client: "דפוס כהן", tab: "x" } })).toEqual(["40213", "דפוס כהן"]);
  });
  it("refuses secrets but not ordinary notes", () => {
    expect(looksLikeSecret("הסיסמה שלי לבינה היא 1234")).toBe(true);
    expect(looksLikeSecret("password: hunter2")).toBe(true);
    expect(looksLikeSecret("sk-abcdefghijklmnopqrstuvwx")).toBe(true);
    expect(looksLikeSecret("הלקוח שכח סיסמה לפורטל, לחזור אליו")).toBe(false);
  });
});

const page = (over: Partial<MemoryPageIndex> & { title: string }): MemoryPageIndex => ({
  id: over.id ?? slugify(over.title),
  slug: slugify(over.title),
  kind: "topic",
  pinned: false,
  ref: null,
  aliases: [],
  links: [],
  link_slugs: [],
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
  ...over,
});

describe("memory context", () => {
  const pages = [
    page({ title: "ישן", updated_at: "2026-10-01T00:00:00Z" }),
    page({ title: "עליי", kind: "about_me", pinned: true }),
    page({ title: "דפוס כהן", kind: "customer", ref: "customer:40213", aliases: ["כהן הדפסות"], links: ["מחירון כרומו"], link_slugs: ["מחירון-כרומו"], updated_at: "2026-12-05T00:00:00Z" }),
    page({ title: "מחירון כרומו", kind: "rule" }),
    page({ title: "נוי נייר", kind: "supplier", aliases: ["7781"], links: ["דפוס כהן"], link_slugs: ["דפוס-כהן"] }),
    page({ title: "גטר", kind: "supplier" }),
  ];
  it("orders pinned, then pages on screen or named, then one link away, then titles", () => {
    const plan = planContext(pages, { text: "כמה הזמין הלקוח החודש?", screen: { selectedEntity: { clientRef: "40213" } } });
    expect(plan.pinned.map((p) => p.title)).toEqual(["עליי"]);
    expect(plan.seed.map((p) => p.title)).toEqual(["דפוס כהן"]);
    expect(plan.near.map((p) => p.title)).toEqual(["מחירון כרומו", "נוי נייר"]);
    expect(plan.rest.map((p) => p.title)).toEqual(["גטר", "ישן"]);
    expect(planContext(pages, { text: "מה עם ספק 7781?" }).seed.map((p) => p.title)).toEqual(["נוי נייר"]);
    expect(planContext(pages, { refs: ["customer:40213"] }).seed.map((p) => p.title)).toEqual(["דפוס כהן"]);
  });
  it("stays within the budget, keeps pinned first and lists the rest by title", () => {
    const plan = planContext(pages, { text: "דפוס כהן" });
    const long = (word: string) => Array.from({ length: 200 }, (_, i) => `- 01.12.2026: ${word} ${i}`).join("\n");
    const bodies = new Map(pages.map((p) => [p.id, long(p.title)]));
    for (const budget of [1500, 3000, 6000]) {
      const text = renderContext(plan, bodies, budget);
      expect(text.length).toBeLessThanOrEqual(budget);
      expect(text.indexOf("## עליי")).toBeGreaterThan(0);
      expect(text.indexOf("## עליי")).toBeLessThan(text.indexOf("## דפוס כהן"));
    }
    const roomy = renderContext(plan, bodies, 6000);
    expect(roomy).toContain("דפים נוספים בזיכרון");
    expect(roomy).toContain("גטר");
    expect(roomy).not.toContain("## גטר");
    expect(renderContext({ pinned: [], seed: [], near: [], rest: [] }, new Map(), 6000)).toBe("");
  });
  it("draws ghost nodes for pages linked but not written", () => {
    const graph = buildGraph([page({ title: "א", links: ["ב", "ג"], link_slugs: ["ב", "ג"] }), page({ title: "ב" })]);
    expect(graph.nodes.map((n) => [n.title, n.kind])).toEqual([["א", "topic"], ["ב", "topic"], ["ג", "ghost"]]);
    expect(graph.edges).toEqual([{ from: "א", to: "ב" }, { from: "א", to: "ג" }]);
  });
  it("searches titles, other names and text, best first", () => {
    const hits = searchPages(
      [
        { id: "1", title: "נוי נייר", kind: "supplier", aliases: [], body: "כרומו מט\nזמן אספקה 3 שבועות" },
        { id: "2", title: "גטר", kind: "supplier", aliases: [], body: "גם כרומו" },
      ],
      "כרומו נוי",
    );
    expect(hits.map((h) => h.title)).toEqual(["נוי נייר", "גטר"]);
    expect(hits[0].lines).toEqual(["כרומו מט"]);
  });
});

describe("memory service", () => {
  it("writes, appends with a dated bullet, records links and backlinks", async () => {
    const store = createInMemoryMemoryStore();
    const memory = createMemoryService(store);
    const created = await memory.write(hila, { title: "עליי", append: "מעדיפה מחיר לטון ולא באחוזים", now: DAY });
    expect(created.created).toBe(true);
    expect(created.page.kind).toBe("about_me");
    expect(created.page.pinned).toBe(true);
    await memory.write(hila, { title: "ייבוא נייר", kind: "rule", append: "לכל ייבוא: 4% ועוד 2,600 ש\"ח לכל 25 טון, ראה [[נוי נייר]]", now: DAY });
    await memory.write(hila, { title: "נוי נייר", kind: "supplier", body: "ספק כרומו", aliases: ["7781"] });
    const read = await memory.read(hila, { title: "נוי  נייר" });
    expect(read?.backlinks.map((b) => b.title)).toEqual(["ייבוא נייר"]);
    const rule = await memory.read(hila, { title: "ייבוא נייר" });
    expect(rule?.page.body).toBe('- 09.12.2026: לכל ייבוא: 4% ועוד 2,600 ש"ח לכל 25 טון, ראה [[נוי נייר]]');
    expect(rule?.links).toEqual([{ title: "נוי נייר", slug: "נוי-נייר", exists: true }]);
    expect(store.events.map((e) => e.action)).toEqual(["create", "create", "create"]);
    const again = await memory.write(hila, { title: "עליי", append: "מעדיפה מחיר לטון ולא באחוזים" });
    expect(again.already).toBe(true);
  });

  it("renames a page and the links to it follow", async () => {
    const memory = createMemoryService(createInMemoryMemoryStore());
    const target = await memory.write(hila, { title: "נוי", kind: "supplier", body: "ספק" });
    await memory.write(hila, { title: "ייבוא", body: "דרך [[נוי|הספק]]" });
    await memory.update(hila, target.page.id, { title: "נוי נייר" });
    const linking = await memory.read(hila, { title: "ייבוא" });
    expect(linking?.page.body).toBe("דרך [[נוי נייר|הספק]]");
    expect((await memory.read(hila, { title: "נוי נייר" }))?.backlinks.map((b) => b.title)).toEqual(["ייבוא"]);
    await memory.write(hila, { title: "גטר", body: "" });
    await expect(memory.update(hila, target.page.id, { title: "גטר" })).rejects.toThrow("MEMORY_TITLE_TAKEN");
  });

  it("forgets lines or pages, wipes everything, refuses secrets", async () => {
    const store = createInMemoryMemoryStore();
    const memory = createMemoryService(store);
    await memory.write(hila, { title: "עליי", body: "- 01.12.2026: א\n- 02.12.2026: ב" });
    expect(await memory.forget(hila, { title: "עליי", text: "ב" })).toMatchObject({ forgotten: true, removedLines: 1 });
    expect((await memory.read(hila, { title: "עליי" }))?.page.body).toBe("- 01.12.2026: א");
    await expect(memory.write(hila, { title: "בינה", append: "הסיסמה שלי היא 1234" })).rejects.toThrow("MEMORY_SECRET_REFUSED");
    await memory.write(hila, { title: "גטר", body: "x" });
    expect(await memory.wipe(hila)).toEqual({ pages: 2 });
    expect(await memory.list(hila)).toEqual([]);
    expect(store.events.at(-1)).toMatchObject({ action: "wipe", source: "chat" });
  });

  it("isolates users: another user cannot read, change, delete or wipe these pages", async () => {
    const store = createInMemoryMemoryStore();
    const memory = createMemoryService(store);
    const mine = await memory.write(hila, { title: "עליי", append: "סוד מסחרי של הילה", now: DAY });
    expect(await memory.read(yuval, { title: "עליי" })).toBeNull();
    expect(await memory.read(yuval, { id: mine.page.id })).toBeNull();
    await expect(memory.update(yuval, mine.page.id, { body: "x" })).rejects.toThrow("MEMORY_NOT_FOUND");
    expect(await memory.remove(yuval, mine.page.id)).toBe(false);
    expect(await memory.search(yuval, "סוד")).toEqual([]);
    expect(await memory.context(yuval, { text: "עליי" })).toBe("");
    await memory.wipe(yuval);
    expect(await memory.list(hila)).toHaveLength(1);
    // Yuval's own page with the same title is a different page.
    await memory.write(yuval, { title: "עליי", body: "של יובל" });
    expect((await memory.read(hila, { title: "עליי" }))?.page.body).toContain("הילה");
  });

  it("refuses a missing or malformed user id and any row that belongs to someone else", async () => {
    const memory = createMemoryService(createInMemoryMemoryStore());
    await expect(memory.list({ userId: "", source: "chat" })).rejects.toThrow("MEMORY_USER_REQUIRED");
    await expect(memory.write({ userId: "hila", source: "ui" }, { title: "x", body: "y" })).rejects.toThrow("MEMORY_USER_REQUIRED");
    await expect(memory.list({ userId: HILA, source: "sms" as never })).rejects.toThrow("MEMORY_SOURCE_INVALID");
    const leaky = createInMemoryMemoryStore();
    await createMemoryService(leaky).write(yuval, { title: "עליי", body: "של יובל" });
    const broken: MemoryStore = { ...leaky, getBySlug: (_user, slug) => leaky.getBySlug(YUVAL, slug), list: () => leaky.list(YUVAL) };
    const guarded = createMemoryService(broken);
    await expect(guarded.read(hila, { title: "עליי" })).rejects.toThrow("MEMORY_USER_MISMATCH");
    await expect(guarded.list(hila)).rejects.toThrow("MEMORY_USER_MISMATCH");
  });

  it("builds the context for one user only, within the budget", async () => {
    const store = createInMemoryMemoryStore();
    const memory = createMemoryService(store);
    await memory.write(hila, { title: "עליי", append: "תשובות קצרות" });
    await memory.write(hila, { title: "דפוס כהן", kind: "customer", ref: "customer:40213", append: "משלמים שוטף+60" });
    await memory.write(yuval, { title: "דפוס כהן", kind: "customer", append: "הערה של יובל" });
    const text = await buildMemoryContext(HILA, { text: "מה המצב עם דפוס כהן?" }, { store, budget: 2000 });
    expect(text).toContain("תשובות קצרות");
    expect(text).toContain("שוטף+60");
    expect(text).not.toContain("יובל");
    expect(text.length).toBeLessThanOrEqual(2000);
  });
});

describe("memory tools", () => {
  it("are bound to the session user and refuse a user named by the model", async () => {
    const store = createInMemoryMemoryStore();
    const service = createMemoryService(store);
    const wrote = await runMemoryTool("memory_write", { title: "עליי", append: "מעדיפה טבלאות" }, hila, service);
    expect(wrote.data).toMatchObject({ saved: true, title: "עליי" });
    expect(wrote.sources).toEqual(["הזיכרון שלי"]);
    await expect(runMemoryTool("memory_read", { title: "עליי", user_id: YUVAL }, hila, service)).rejects.toThrow("MEMORY_SCOPE_FORBIDDEN");
    expect((await runMemoryTool("memory_read", { title: "עליי" }, yuval, service)).data).toMatchObject({ page: null });
    await expect(runMemoryTool("memory_write", { title: "עליי" }, hila, service)).rejects.toThrow("MEMORY_NOTHING_TO_WRITE");
    await expect(runMemoryTool("drop_everything", {}, hila, service)).rejects.toThrow("MEMORY_TOOL_UNKNOWN");
  });

  it("open a chat turn that never throws and caps memory calls", async () => {
    const store = createInMemoryMemoryStore();
    const service = createMemoryService(store);
    await service.write(hila, { title: "עליי", append: "מעדיפה מחיר לטון" });
    const turn = await openMemoryTurn({ userId: HILA, source: "chat", text: "כמה עולה ייבוא?", service });
    expect(turn.rules).toContain("memory_write");
    expect(turn.context).toContain("מעדיפה מחיר לטון");
    expect(turn.tools.map((t) => t.name)).toEqual(["memory_search", "memory_read", "memory_write", "memory_forget"]);
    expect(turn.handles("memory_read")).toBe(true);
    expect(turn.handles("query_analytics")).toBe(false);
    expect(JSON.parse(await turn.runJson("memory_write", '{"title":"ייבוא","append":"4% ועוד 2,600 ש\\"ח"}'))).toMatchObject({ data: { saved: true } });
    expect(turn.written).toEqual(["ייבוא"]);
    expect(JSON.parse(await turn.runJson("memory_read", { title: "x", userId: YUVAL }))).toEqual({ error: "MEMORY_SCOPE_FORBIDDEN" });
    for (let i = 0; i < 4; i += 1) await turn.runJson("memory_search", { query: "x" });
    expect(JSON.parse(await turn.runJson("memory_search", { query: "x" }))).toEqual({ error: "MEMORY_CALL_LIMIT_REACHED" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failing = { ...service, context: async () => { throw new Error("MEMORY_UNAVAILABLE"); } };
    const quiet = await openMemoryTurn({ userId: HILA, source: "chat", text: "x", service: failing });
    expect(quiet.context).toBe("");
    warn.mockRestore();
  });
});
