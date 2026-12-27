import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { createServiceSupabase } from "@/lib/supabase/client";
import { findQuotes, indexQuote, parseQuoteFilter, type SourceQuote } from "./quote-search";

type Chunk = { sha: string; count: number };
type Manifest = { files: Record<string, Chunk>; synced: string; full: string; count: number };
type Block = ReturnType<typeof indexQuote>[];
type Archive = { meta: Manifest; blocks: Map<string, Block>; entries: Block; expires: number };
const registry = globalThis as typeof globalThis & { __binaQuotes?: { archive?: Archive; loading?: Promise<Archive> } };
const state = (registry.__binaQuotes ??= {} as { archive?: Archive; loading?: Promise<Archive> });

// Cache the private source only. Resolve the signed-in viewer's current assignments for every search.
async function refresh(): Promise<Archive> {
  const bucket = createServiceSupabase().storage.from("sales-bina-quotes");
  async function download(key: string) {
    const { data, error } = await bucket.download(key);
    if (error || !data) throw new Error("SALES_ARCHIVE_UNAVAILABLE");
    return Buffer.from(await data.arrayBuffer());
  }
  const meta: Manifest = JSON.parse((await download("index.json")).toString());
  if (!meta.count || !meta.synced || !meta.full) throw new Error("SALES_ARCHIVE_UNAVAILABLE");
  const todo = Object.values(meta.files);
  const blocks = new Map<string, Block>();
  async function worker() {
    for (let chunk = todo.pop(); chunk; chunk = todo.pop()) {
      const old = state.archive?.blocks.get(chunk.sha);
      if (old) {
        blocks.set(chunk.sha, old);
        continue;
      }
      if (!/^[a-f0-9]{64}$/.test(chunk.sha)) throw new Error("SALES_ARCHIVE_UNAVAILABLE");
      const bytes = await download(chunk.sha + ".gz");
      if (createHash("sha256").update(bytes).digest("hex") !== chunk.sha) throw new Error("SALES_ARCHIVE_UNAVAILABLE");
      const quotes: SourceQuote[] = JSON.parse(gunzipSync(bytes, { maxOutputLength: 16 * 1024 * 1024 }).toString());
      if (quotes.length !== chunk.count) throw new Error("SALES_ARCHIVE_UNAVAILABLE");
      blocks.set(chunk.sha, quotes.map(indexQuote));
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  const entries = Array.from(blocks.values()).flat();
  if (entries.length !== meta.count) throw new Error("SALES_ARCHIVE_UNAVAILABLE");
  entries.sort((a, b) => (b.row.date ?? "").localeCompare(a.row.date ?? "") || b.row.number - a.row.number);
  return { meta, blocks, entries, expires: Date.now() + 180000 };
}

async function getArchive() {
  if (state.archive && state.archive.expires > Date.now()) return state.archive;
  state.loading ??= refresh()
    .then((value) => (state.archive = value))
    .finally(() => {
      state.loading = undefined;
    });
  return state.loading;
}

async function access(id: string, team: boolean) {
  const cards = new Set<number>(),
    aliases = new Set<string>();
  if (!team) {
    const db = createServiceSupabase();
    const names = await db.from("sales_owner_aliases").select("source_name").eq("sales_user_id", id);
    if (names.error) throw new Error("SALES_ACCESS_UNAVAILABLE");
    for (const row of names.data) aliases.add(row.source_name.trim());
    for (let start = 0; ; start += 1000) {
      const { data, error } = await db
        .from("sales_account_assignments")
        .select("customer_code")
        .eq("sales_user_id", id)
        .is("valid_to", null)
        .not("customer_code", "is", null)
        .order("customer_code")
        .range(start, start + 999);
      if (error) throw new Error("SALES_ACCESS_UNAVAILABLE");
      for (const row of data) cards.add(Number(row.customer_code));
      if (data.length < 1000) break;
    }
  }
  return { cards, aliases, team };
}

export async function searchBinaQuotes(input: Record<string, unknown>, viewer: { id: string; team: boolean }, limit = 15) {
  const filter = parseQuoteFilter(input);
  const [source, permissions] = await Promise.all([getArchive(), access(viewer.id, viewer.team)]);
  return { ...findQuotes(source.entries, permissions, filter, limit), synced: source.meta.synced, full: source.meta.full };
}

export async function warmQuotes() {
  await getArchive();
}
