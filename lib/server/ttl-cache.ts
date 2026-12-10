/**
 * Small per-process cache with TTL, LRU bound, in-flight coalescing and tag invalidation.
 *
 * - Concurrent reads of one key share one load; failures are never kept.
 * - An entry carries tags; `invalidateTags(["bina"])` drops every entry with one of them, at once, in this process.
 *   A load that was already running is dropped too: its callers get their answer, but it is not stored (it may
 *   have read the rows from before the write that caused the invalidation).
 * - Render runs one instance. With more than one, an invalidation reaches only the instance that ran it; the TTL is
 *   what bounds staleness on the others, so every cache picks a TTL it can live with as the cross-instance bound.
 */

type Entry = {
  value: Promise<unknown>;
  pending: boolean;
  expiresAt: number;
  tags: readonly string[];
};

const MAX_ENTRIES = 500;
// On globalThis so every route bundle of the server process shares one store (and one invalidation).
const store = globalThis as { __gestelitTtlCache?: Map<string, Entry> };
const entries = (store.__gestelitTtlCache ??= new Map<string, Entry>());

export type CacheOptions = {
  ttlMs: number;
  tags?: readonly string[];
};

export function cached<T>(key: string, options: CacheOptions, load: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const existing = entries.get(key);
  if (existing && (existing.pending || existing.expiresAt > now)) {
    // LRU touch.
    entries.delete(key);
    entries.set(key, existing);
    return existing.value as Promise<T>;
  }
  if (existing) entries.delete(key);
  while (entries.size >= MAX_ENTRIES) entries.delete(entries.keys().next().value!);
  const tags = options.tags ?? [];
  const entry: Entry = { value: Promise.resolve(), pending: true, expiresAt: 0, tags };
  entry.value = Promise.resolve()
    .then(load)
    .then(
      (value) => {
        entry.pending = false;
        entry.expiresAt = Date.now() + options.ttlMs;
        return value;
      },
      (error: unknown) => {
        if (entries.get(key) === entry) entries.delete(key);
        throw error;
      },
    );
  entries.set(key, entry);
  return entry.value as Promise<T>;
}

/** Drop every entry tagged with any of `tags` (loads still running included: they finish but are not kept). */
export function invalidateTags(tags: readonly string[]) {
  for (const [key, entry] of entries) if (entry.tags.some((tag) => tags.includes(tag))) entries.delete(key);
}

/** Drop every entry whose key starts with `prefix` (everything when omitted). */
export function invalidatePrefix(prefix?: string) {
  for (const key of entries.keys()) if (!prefix || key.startsWith(prefix)) entries.delete(key);
}

/** Stable cache key from a name and parameters (sorted, so the order of query params never matters). */
export function cacheKey(name: string, params: Record<string, unknown> = {}) {
  const parts = Object.keys(params)
    .sort()
    .filter((key) => params[key] !== undefined)
    .map((key) => `${key}=${JSON.stringify(params[key])}`);
  return `${name}?${parts.join("&")}`;
}
