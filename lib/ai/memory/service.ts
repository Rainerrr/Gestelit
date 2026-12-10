import {
  ABOUT_ME_TITLE,
  CONTEXT_CHARS,
  MAX_ALIASES,
  MAX_PAGES,
  MEMORY_SOURCES,
  PAGE_CHARS,
  appendBullet,
  bulletText,
  buildGraph,
  clip,
  isMemoryKind,
  linkTargets,
  looksLikeSecret,
  normalizeTitle,
  planContext,
  renderContext,
  rewriteLinks,
  searchPages,
  slugify,
  withoutSimilarBullets,
  type MemoryKind,
  type MemoryPage,
  type MemoryPageIndex,
  type MemorySource,
} from "./core";
import { MemorySlugTakenError, type MemoryStore } from "./store";

/** Pages that hold the user's own preferences: a preference said again elsewhere is merged, never kept twice. */
const PREFERENCE_KINDS = new Set<MemoryKind>(["about_me", "preference", "rule"]);

/**
 * The memory operations. Every one takes the actor — the signed-in user's id, taken from the session by the caller
 * (an API route or the chat turn), never from the model or the browser — and touches only that user's pages.
 * A row that comes back for anyone else is refused (MEMORY_USER_MISMATCH), whatever the store did.
 */
export type MemoryActor = { userId: string; source: MemorySource };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REF = /^(customer|supplier|item|person):[^\s]{1,60}$/;

export const assertActor = (actor: MemoryActor) => {
  if (!actor || typeof actor.userId !== "string" || !UUID.test(actor.userId)) throw new Error("MEMORY_USER_REQUIRED");
  if (!(MEMORY_SOURCES as readonly string[]).includes(actor.source)) throw new Error("MEMORY_SOURCE_INVALID");
};

const own = <T extends { user_id: string }>(actor: MemoryActor, row: T | null): T | null => {
  if (row && row.user_id !== actor.userId) throw new Error("MEMORY_USER_MISMATCH");
  return row;
};
const ownAll = <T extends { user_id: string }>(actor: MemoryActor, rows: T[]): T[] => {
  rows.forEach((row) => own(actor, row));
  return rows;
};

const cleanAliases = (values: unknown, current: string[] = []) => {
  const list = Array.isArray(values) ? values : typeof values === "string" ? values.split(",") : [];
  const merged = [...current, ...list.map((value) => normalizeTitle(value))].filter(Boolean);
  const seen = new Set<string>();
  return merged.filter((alias) => (seen.has(alias.toLowerCase()) ? false : (seen.add(alias.toLowerCase()), true))).slice(0, MAX_ALIASES);
};

const refuseSecrets = (...texts: Array<string | undefined>) => {
  if (texts.some((text) => text && looksLikeSecret(text))) throw new Error("MEMORY_SECRET_REFUSED");
};

export type MemoryWriteInput = {
  title: string;
  body?: string;
  append?: string;
  kind?: string;
  pinned?: boolean;
  aliases?: unknown;
  ref?: string | null;
  now?: Date;
};

export type MemoryReadResult = {
  page: MemoryPage;
  links: Array<{ title: string; slug: string; exists: boolean }>;
  backlinks: Array<{ id: string; title: string; kind: MemoryKind }>;
};

export const createMemoryService = (store: MemoryStore) => {
  const read = async (actor: MemoryActor, by: { id?: string; title?: string }): Promise<MemoryReadResult | null> => {
    assertActor(actor);
    const page = own(
      actor,
      by.id ? (UUID.test(by.id) ? await store.getById(actor.userId, by.id) : null) : await store.getBySlug(actor.userId, slugify(normalizeTitle(by.title))),
    );
    if (!page) return null;
    const [index, linking] = await Promise.all([store.list(actor.userId), store.linkingTo(actor.userId, page.slug)]);
    const have = new Set(index.map((item) => item.slug));
    return {
      page,
      links: page.links.map((title, position) => ({ title, slug: page.link_slugs[position] ?? slugify(title), exists: have.has(page.link_slugs[position] ?? "") })),
      backlinks: ownAll(actor, linking).filter((item) => item.id !== page.id).map((item) => ({ id: item.id, title: item.title, kind: item.kind })),
    };
  };

  /**
   * A preference said again on another page ("העדפות טבלאות רכש" and "עליי"): the older wording leaves that page, so
   * the list holds one line per preference. Only preference-like pages (עליי, preference, rule). Returns the text it
   * replaced, if any. Never fails the write.
   */
  const mergeAcrossPages = async (actor: MemoryActor, pageId: string, kind: MemoryKind, append: string | undefined): Promise<string | null> => {
    if (!append?.trim() || !PREFERENCE_KINDS.has(kind)) return null;
    try {
      const others = ownAll(actor, await store.list(actor.userId)).filter((page) => page.id !== pageId && (PREFERENCE_KINDS.has(page.kind) || /העדפ/.test(page.title))).slice(0, 12);
      let replaced: string | null = null;
      for (const other of others) {
        const full = own(actor, await store.getById(actor.userId, other.id));
        if (!full) continue;
        const body = withoutSimilarBullets(full.body, append);
        if (body === null) continue;
        replaced ??= full.body.split("\n").map(bulletText).find((line) => line && !body.includes(line)) ?? null;
        const { links, linkSlugs } = linkTargets(body, full.title);
        await store.update(actor.userId, full.id, { body, links, link_slugs: linkSlugs });
        await store.logEvent({ userId: actor.userId, pageId: full.id, pageTitle: full.title, action: "replace", source: actor.source });
      }
      return replaced;
    } catch {
      return null;
    }
  };

  const write = async (actor: MemoryActor, input: MemoryWriteInput) => {
    assertActor(actor);
    const title = normalizeTitle(input.title);
    const slug = slugify(title);
    if (!title || !slug) throw new Error("MEMORY_TITLE_REQUIRED");
    refuseSecrets(title, input.body, input.append);
    const current = own(actor, await store.getBySlug(actor.userId, slug));
    let body = current?.body ?? "";
    let action: "create" | "append" | "replace" | "update" = current ? "update" : "create";
    // What the page held before this write ("ביטול" restores it) and the note a similar one replaced.
    const previousBody = current?.body ?? null;
    let replaced: string | null = null;
    if (typeof input.append === "string" && input.append.trim()) {
      const next = appendBullet(body, input.append, input.now);
      if (next.already && current) return { page: current, created: false, already: true, previousBody, replaced };
      replaced = next.replaced;
      body = next.body;
      if (current) action = "append";
    } else if (typeof input.body === "string") {
      body = input.body.replace(/\r\n/g, "\n");
      if (current) action = "replace";
    }
    body = clip(body.trim(), PAGE_CHARS); // full: the oldest bullets go, never the new one
    const kind: MemoryKind = isMemoryKind(input.kind) ? input.kind : current?.kind ?? (title === ABOUT_ME_TITLE ? "about_me" : "topic");
    const ref = typeof input.ref === "string" && REF.test(input.ref.trim()) ? input.ref.trim() : current?.ref ?? null;
    const { links, linkSlugs } = linkTargets(body, title);
    const fields = {
      title: current ? current.title : title,
      kind,
      body,
      pinned: typeof input.pinned === "boolean" ? input.pinned : current?.pinned ?? kind === "about_me",
      ref,
      aliases: cleanAliases(input.aliases, current?.aliases),
      links,
      link_slugs: linkSlugs,
    };
    if (current) {
      const page = own(actor, await store.update(actor.userId, current.id, fields));
      if (!page) throw new Error("MEMORY_NOT_FOUND");
      await store.logEvent({ userId: actor.userId, pageId: page.id, pageTitle: page.title, action, source: actor.source });
      replaced = (await mergeAcrossPages(actor, page.id, kind, input.append)) ?? replaced;
      return { page, created: false, already: false, previousBody, replaced };
    }
    if ((await store.count(actor.userId)) >= MAX_PAGES) throw new Error("MEMORY_FULL");
    try {
      const page = own(actor, await store.insert({ ...fields, user_id: actor.userId, slug }))!;
      await store.logEvent({ userId: actor.userId, pageId: page.id, pageTitle: page.title, action: "create", source: actor.source });
      const replaced = await mergeAcrossPages(actor, page.id, kind, input.append);
      return { page, created: true, already: false, previousBody: null, replaced };
    } catch (error) {
      if (!(error instanceof MemorySlugTakenError)) throw error;
      return write(actor, input); // written at the same moment from elsewhere: now it exists, so this updates it
    }
  };

  /** The "הזיכרון שלי" screen's edit: title (rename, links to it follow), body, kind, pin, other names. */
  const update = async (
    actor: MemoryActor,
    id: string,
    patch: { title?: string; body?: string; kind?: string; pinned?: boolean; aliases?: unknown },
  ) => {
    assertActor(actor);
    const current = UUID.test(id) ? own(actor, await store.getById(actor.userId, id)) : null;
    if (!current) throw new Error("MEMORY_NOT_FOUND");
    const title = patch.title === undefined ? current.title : normalizeTitle(patch.title);
    const slug = slugify(title);
    if (!title || !slug) throw new Error("MEMORY_TITLE_REQUIRED");
    const body = patch.body === undefined ? current.body : clip(patch.body.replace(/\r\n/g, "\n").trim(), PAGE_CHARS);
    refuseSecrets(patch.title, patch.body);
    const renamed = slug !== current.slug;
    if (renamed && own(actor, await store.getBySlug(actor.userId, slug))) throw new Error("MEMORY_TITLE_TAKEN");
    const { links, linkSlugs } = linkTargets(body, title);
    let page: MemoryPage | null;
    try {
      page = own(
        actor,
        await store.update(actor.userId, current.id, {
          title,
          slug,
          body,
          kind: isMemoryKind(patch.kind) ? patch.kind : current.kind,
          pinned: typeof patch.pinned === "boolean" ? patch.pinned : current.pinned,
          aliases: patch.aliases === undefined ? current.aliases : cleanAliases(patch.aliases),
          links,
          link_slugs: linkSlugs,
        }),
      );
    } catch (error) {
      if (error instanceof MemorySlugTakenError) throw new Error("MEMORY_TITLE_TAKEN");
      throw error;
    }
    if (!page) throw new Error("MEMORY_NOT_FOUND");
    if (renamed) {
      // Obsidian's way: pages that linked to the old title now link to the new one.
      for (const other of ownAll(actor, await store.linkingTo(actor.userId, current.slug))) {
        if (other.id === page.id) continue;
        const nextBody = rewriteLinks(other.body, current.slug, title);
        const next = linkTargets(nextBody, other.title);
        await store.update(actor.userId, other.id, { body: nextBody, links: next.links, link_slugs: next.linkSlugs });
      }
    }
    await store.logEvent({ userId: actor.userId, pageId: page.id, pageTitle: page.title, action: renamed ? "rename" : "update", source: actor.source });
    return page;
  };

  const remove = async (actor: MemoryActor, id: string) => {
    assertActor(actor);
    if (!UUID.test(id)) return false;
    const removed = own(actor, await store.remove(actor.userId, id));
    if (!removed) return false;
    await store.logEvent({ userId: actor.userId, pageId: null, pageTitle: null, action: "delete", source: actor.source });
    return true;
  };

  /** "תשכח ש…": removes the lines of a page that contain the text, or the whole page when no text is given. */
  const forget = async (actor: MemoryActor, input: { title: string; text?: string }) => {
    assertActor(actor);
    const page = own(actor, await store.getBySlug(actor.userId, slugify(normalizeTitle(input.title))));
    if (!page) return { forgotten: false as const, reason: "NOT_FOUND" };
    const text = (input.text ?? "").replace(/\s+/g, " ").trim().toLowerCase();
    if (!text) return { forgotten: await remove(actor, page.id), page: page.title, removedLines: null };
    const lines = page.body.split("\n");
    const keep = lines.filter((line) => !line.toLowerCase().includes(text));
    if (keep.length === lines.length) return { forgotten: false as const, reason: "TEXT_NOT_FOUND", page: page.title };
    const body = keep.join("\n").trim();
    const next = linkTargets(body, page.title);
    await store.update(actor.userId, page.id, { body, links: next.links, link_slugs: next.linkSlugs });
    await store.logEvent({ userId: actor.userId, pageId: page.id, pageTitle: page.title, action: "update", source: actor.source });
    return { forgotten: true as const, page: page.title, removedLines: lines.length - keep.length };
  };

  const wipe = async (actor: MemoryActor) => {
    assertActor(actor);
    const pages = await store.removeAll(actor.userId);
    await store.logEvent({ userId: actor.userId, pageId: null, pageTitle: null, action: "wipe", source: actor.source });
    return { pages };
  };

  const list = async (actor: MemoryActor): Promise<MemoryPageIndex[]> => {
    assertActor(actor);
    return ownAll(actor, await store.list(actor.userId)).map((row) => {
      const page: MemoryPageIndex & { user_id?: string } = { ...row };
      delete page.user_id;
      return page;
    });
  };

  const search = async (actor: MemoryActor, query: string, limit = 8) => {
    assertActor(actor);
    return searchPages(ownAll(actor, await store.listWithBodies(actor.userId)), query, limit);
  };

  const graph = async (actor: MemoryActor) => {
    assertActor(actor);
    return buildGraph(await list(actor));
  };

  /** What the model is told about this user for one question, within the budget (see planContext). */
  const context = async (
    actor: MemoryActor,
    input: { text?: string; refs?: string[]; screen?: Record<string, unknown> | null },
    budget = CONTEXT_CHARS,
  ) => {
    const index = await list(actor);
    if (!index.length) return "";
    const plan = planContext(index, input);
    const chosen = [...plan.pinned, ...plan.seed, ...plan.near];
    const pages = ownAll(actor, await store.getByIds(actor.userId, chosen.map((page) => page.id)));
    return renderContext(plan, new Map(pages.map((page) => [page.id, page.body])), budget);
  };

  return { read, write, update, remove, forget, wipe, list, search, graph, context };
};

export type MemoryService = ReturnType<typeof createMemoryService>;

export const getMemoryService = async () => {
  const { createSupabaseMemoryStore } = await import("./store");
  return createMemoryService(await createSupabaseMemoryStore());
};

/** buildMemoryContext(userId, {screen?, refs?, text}): the memory text for one question (see service.context). */
export const buildMemoryContext = async (
  userId: string,
  input: { text?: string; refs?: string[]; screen?: Record<string, unknown> | null },
  options: { store?: MemoryStore; budget?: number; source?: MemorySource } = {},
) => {
  const service = options.store ? createMemoryService(options.store) : await getMemoryService();
  return service.context({ userId, source: options.source ?? "chat" }, input, options.budget ?? CONTEXT_CHARS);
};

