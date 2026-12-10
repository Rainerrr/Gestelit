import type { MemoryKind, MemoryPage, MemoryPageIndex, MemorySource } from "./core";

/**
 * Where memory pages live. Every call names the owner; an implementation must only ever touch that owner's rows.
 * The Supabase store runs with the service role (the tables have no anon/authenticated access), so the owner filter
 * below is the boundary — and the service re-checks every returned row (lib/ai/memory/service.ts).
 */
export type MemoryEventAction = "create" | "replace" | "append" | "update" | "rename" | "delete" | "wipe";
export type MemoryPageInsert = Omit<MemoryPage, "id" | "created_at" | "updated_at">;
export type MemoryPagePatch = Partial<Pick<MemoryPage, "title" | "slug" | "kind" | "body" | "pinned" | "ref" | "aliases" | "links" | "link_slugs">>;

export interface MemoryStore {
  list(userId: string): Promise<Array<MemoryPageIndex & { user_id: string }>>;
  listWithBodies(userId: string): Promise<MemoryPage[]>;
  getBySlug(userId: string, slug: string): Promise<MemoryPage | null>;
  getById(userId: string, id: string): Promise<MemoryPage | null>;
  getByIds(userId: string, ids: string[]): Promise<MemoryPage[]>;
  linkingTo(userId: string, slug: string): Promise<MemoryPage[]>;
  count(userId: string): Promise<number>;
  insert(row: MemoryPageInsert): Promise<MemoryPage>;
  update(userId: string, id: string, patch: MemoryPagePatch): Promise<MemoryPage | null>;
  remove(userId: string, id: string): Promise<MemoryPage | null>;
  removeAll(userId: string): Promise<number>;
  logEvent(event: { userId: string; pageId: string | null; pageTitle: string | null; action: MemoryEventAction; source: MemorySource }): Promise<void>;
}

export class MemorySlugTakenError extends Error {
  constructor() {
    super("MEMORY_SLUG_TAKEN");
  }
}

const INDEX_COLUMNS = "id,user_id,title,slug,kind,pinned,ref,aliases,links,link_slugs,created_at,updated_at";
const PAGE_COLUMNS = `${INDEX_COLUMNS},body`;

type Row = Record<string, unknown>;
const toIndex = (row: Row): MemoryPageIndex & { user_id: string } => ({
  id: String(row.id),
  user_id: String(row.user_id),
  title: String(row.title),
  slug: String(row.slug),
  kind: row.kind as MemoryKind,
  pinned: Boolean(row.pinned),
  ref: (row.ref as string | null) ?? null,
  aliases: (row.aliases as string[] | null) ?? [],
  links: (row.links as string[] | null) ?? [],
  link_slugs: (row.link_slugs as string[] | null) ?? [],
  created_at: String(row.created_at),
  updated_at: String(row.updated_at),
});
const toPage = (row: Row): MemoryPage => ({ ...toIndex(row), body: String(row.body ?? "") });

const fail = (error: { code?: string; message?: string } | null) => {
  if (!error) return;
  if (error.code === "23505") throw new MemorySlugTakenError();
  throw new Error("MEMORY_UNAVAILABLE");
};

export const createSupabaseMemoryStore = async (): Promise<MemoryStore> => {
  const { createServiceSupabase } = await import("@/lib/supabase/client");
  const db = createServiceSupabase();
  const pages = () => db.from("ai_memory_pages");
  return {
    async list(userId) {
      const { data, error } = await pages().select(INDEX_COLUMNS).eq("user_id", userId).order("updated_at", { ascending: false }).limit(1000);
      fail(error);
      return (data ?? []).map((row) => toIndex(row as Row));
    },
    async listWithBodies(userId) {
      const { data, error } = await pages().select(PAGE_COLUMNS).eq("user_id", userId).order("updated_at", { ascending: false }).limit(1000);
      fail(error);
      return (data ?? []).map((row) => toPage(row as Row));
    },
    async getBySlug(userId, slug) {
      const { data, error } = await pages().select(PAGE_COLUMNS).eq("user_id", userId).eq("slug", slug).maybeSingle();
      fail(error);
      return data ? toPage(data as Row) : null;
    },
    async getById(userId, id) {
      const { data, error } = await pages().select(PAGE_COLUMNS).eq("user_id", userId).eq("id", id).maybeSingle();
      fail(error);
      return data ? toPage(data as Row) : null;
    },
    async getByIds(userId, ids) {
      if (!ids.length) return [];
      const { data, error } = await pages().select(PAGE_COLUMNS).eq("user_id", userId).in("id", ids);
      fail(error);
      return (data ?? []).map((row) => toPage(row as Row));
    },
    async linkingTo(userId, slug) {
      const { data, error } = await pages().select(PAGE_COLUMNS).eq("user_id", userId).contains("link_slugs", [slug]).order("title");
      fail(error);
      return (data ?? []).map((row) => toPage(row as Row));
    },
    async count(userId) {
      const { count, error } = await pages().select("id", { count: "exact", head: true }).eq("user_id", userId);
      fail(error);
      return count ?? 0;
    },
    async insert(row) {
      const { data, error } = await pages().insert(row).select(PAGE_COLUMNS).single();
      fail(error);
      return toPage(data as Row);
    },
    async update(userId, id, patch) {
      const { data, error } = await pages()
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq("user_id", userId)
        .eq("id", id)
        .select(PAGE_COLUMNS)
        .maybeSingle();
      fail(error);
      return data ? toPage(data as Row) : null;
    },
    async remove(userId, id) {
      // Forget means forget: the audit keeps the action, not the page's title (often a person's or customer's name).
      const { error: scrubError } = await db.from("ai_memory_events").update({ page_title: null }).eq("user_id", userId).eq("page_id", id);
      fail(scrubError);
      const { data, error } = await pages().delete().eq("user_id", userId).eq("id", id).select(PAGE_COLUMNS).maybeSingle();
      fail(error);
      return data ? toPage(data as Row) : null;
    },
    async removeAll(userId) {
      const { error: scrubError } = await db.from("ai_memory_events").update({ page_title: null }).eq("user_id", userId);
      fail(scrubError);
      const { data, error } = await pages().delete().eq("user_id", userId).select("id");
      fail(error);
      return data?.length ?? 0;
    },
    async logEvent(event) {
      // The audit is best effort: a write that succeeded is never reported as failed because its log row failed.
      const { error } = await db.from("ai_memory_events").insert({
        user_id: event.userId,
        page_id: event.pageId,
        page_title: event.pageTitle,
        action: event.action,
        source: event.source,
      });
      if (error) console.warn("AI_MEMORY_EVENT_FAILED", { action: event.action });
    },
  };
};

/** An in-process store with the same owner rules, for tests and local tooling. */
export const createInMemoryMemoryStore = () => {
  const rows = new Map<string, MemoryPage>();
  const events: Array<{ userId: string; pageId: string | null; pageTitle: string | null; action: MemoryEventAction; source: MemorySource }> = [];
  let clock = Date.parse("2026-12-09T08:00:00Z");
  let sequence = 0;
  const tick = () => new Date((clock += 1000)).toISOString();
  const mine = (userId: string) => [...rows.values()].filter((row) => row.user_id === userId);
  const store: MemoryStore & { rows: Map<string, MemoryPage>; events: typeof events } = {
    rows,
    events,
    async list(userId) {
      return mine(userId)
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
        .map((row) => {
          const { body, ...index } = row;
          void body;
          return index;
        });
    },
    async listWithBodies(userId) {
      return mine(userId).sort((a, b) => b.updated_at.localeCompare(a.updated_at)).map((row) => ({ ...row }));
    },
    async getBySlug(userId, slug) {
      const row = mine(userId).find((page) => page.slug === slug);
      return row ? { ...row } : null;
    },
    async getById(userId, id) {
      const row = rows.get(id);
      return row && row.user_id === userId ? { ...row } : null;
    },
    async getByIds(userId, ids) {
      return ids.flatMap((id) => {
        const row = rows.get(id);
        return row && row.user_id === userId ? [{ ...row }] : [];
      });
    },
    async linkingTo(userId, slug) {
      return mine(userId).filter((row) => row.link_slugs.includes(slug)).map((row) => ({ ...row }));
    },
    async count(userId) {
      return mine(userId).length;
    },
    async insert(row) {
      if (mine(row.user_id).some((page) => page.slug === row.slug)) throw new MemorySlugTakenError();
      const at = tick();
      const page: MemoryPage = { ...row, id: `00000000-0000-4000-8000-${String(++sequence).padStart(12, "0")}`, created_at: at, updated_at: at };
      rows.set(page.id, page);
      return { ...page };
    },
    async update(userId, id, patch) {
      const row = rows.get(id);
      if (!row || row.user_id !== userId) return null;
      if (patch.slug && patch.slug !== row.slug && mine(userId).some((page) => page.slug === patch.slug)) throw new MemorySlugTakenError();
      const next = { ...row, ...patch, updated_at: tick() };
      rows.set(id, next);
      return { ...next };
    },
    async remove(userId, id) {
      const row = rows.get(id);
      if (!row || row.user_id !== userId) return null;
      events.forEach((event) => { if (event.userId === userId && event.pageId === id) event.pageTitle = null; });
      rows.delete(id);
      return row;
    },
    async removeAll(userId) {
      events.forEach((event) => { if (event.userId === userId) event.pageTitle = null; });
      const own = mine(userId);
      own.forEach((row) => rows.delete(row.id));
      return own.length;
    },
    async logEvent(event) {
      events.push(event);
    },
  };
  return store;
};
