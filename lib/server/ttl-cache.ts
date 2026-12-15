/**
 * Small per-process caches with TTL, LRU bound, in-flight coalescing and tag invalidation.
 *
 * `cached` (hard TTL):
 * - Concurrent reads of one key share one load; failures are never kept.
 * - An entry carries tags; `invalidateTags(["bina"])` drops every entry with one of them, at once, in this process.
 *   A load that was already running is dropped too: its callers get their answer, but it is not stored (it may
 *   have read the rows from before the write that caused the invalidation).
 *
 * `cachedSwr` (stale-while-revalidate, perf Dec 2026), for reads whose source changes on a known schedule (BINA rows
 * change only with the hourly sync):
 * - Single flight: at most one load per key at a time; every concurrent caller shares it.
 * - Fresh (younger than freshMs): served from memory. Stale but younger than maxStaleMs: served from memory at once
 *   while ONE background refresh runs (background refreshes are queued, at most 2 at a time, so a burst of stale
 *   keys never becomes a burst of database queries). Older, or never loaded: the caller waits for the load.
 * - `markStale(prefix)` (the BINA sync) keeps the values but makes them stale: readers keep getting an answer
 *   immediately, and `refreshStale(prefix)` (run when the sync burst ends) reloads them one by one.
 * - `invalidatePrefix` / `invalidateTags` (in-app writes) DROP entries, so the writer's next read waits for fresh rows.
 *   A load that was running when its entry was dropped answers its callers but is not stored.
 * - A failed background refresh keeps the previous value (and waits a little before the next try); a failed load
 *   with no previous value fails the caller and is never stored.
 *
 * Render runs one instance. With more than one, an invalidation reaches only the instance that ran it; the TTL is
 * what bounds staleness on the others, so every cache picks a TTL it can live with as the cross-instance bound.
 */

type Entry = {
  value: Promise<unknown>;
  pending: boolean;
  expiresAt: number;
  tags: readonly string[];
};

type SwrEntry = {
  key: string;
  tags: readonly string[];
  freshMs: number;
  maxStaleMs: number;
  load: () => Promise<unknown>;
  has: boolean;
  data: unknown;
  loadedAt: number;
  freshUntil: number;
  inflight: Promise<unknown> | null;
  /** Bumped by markStale: a load that started before it is stored as stale. */
  generation: number;
  lastUsedAt: number;
};

const MAX_ENTRIES = 500;
const MAX_SWR_ENTRIES = 500;
/** A stale entry is not refreshed in the background more often than this (the sync marks keys stale per batch). */
const MIN_BACKGROUND_REFRESH_MS = 30_000;
/** After a failed background refresh, the stale value is served this long before the next try. */
const RETRY_AFTER_FAILURE_MS = 15_000;
const BACKGROUND_CONCURRENCY = 2;

// On globalThis so every route bundle of the server process shares one store (and one invalidation).
const store = globalThis as {
  __gestelitTtlCache?: Map<string, Entry>;
  __gestelitSwrCache?: Map<string, SwrEntry>;
  __gestelitSwrQueue?: { running: number; waiting: Array<() => void> };
};
const entries = (store.__gestelitTtlCache ??= new Map<string, Entry>());
const swrEntries = (store.__gestelitSwrCache ??= new Map<string, SwrEntry>());
const queue = (store.__gestelitSwrQueue ??= { running: 0, waiting: [] });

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

export type SwrOptions = {
  /** Served without any reload while younger than this. */
  freshMs: number;
  /** Served at once (with a background reload) while younger than this; older values make the caller wait. */
  maxStaleMs: number;
  tags?: readonly string[];
};

function runInBackground(task: () => Promise<unknown>) {
  const start = () => {
    queue.running += 1;
    task()
      .catch(() => undefined)
      .finally(() => {
        queue.running -= 1;
        queue.waiting.shift()?.();
      });
  };
  if (queue.running < BACKGROUND_CONCURRENCY) start();
  else queue.waiting.push(start);
}

function startLoad(entry: SwrEntry): Promise<unknown> {
  if (entry.inflight) return entry.inflight;
  const generation = entry.generation;
  const promise = Promise.resolve()
    .then(entry.load)
    .then((value) => {
      if (swrEntries.get(entry.key) === entry) {
        entry.has = true;
        entry.data = value;
        entry.loadedAt = Date.now();
        // Marked stale while loading: the rows read may predate the change, so keep the value but reload later.
        entry.freshUntil = entry.generation === generation ? entry.loadedAt + entry.freshMs : 0;
      }
      return value;
    })
    .finally(() => {
      if (entry.inflight === promise) entry.inflight = null;
    });
  entry.inflight = promise;
  return promise;
}

function refreshInBackground(entry: SwrEntry) {
  if (entry.inflight) return;
  // Hold the in-flight slot while queued, so further stale reads do not queue a second refresh (and a caller that
  // must wait meanwhile shares this load).
  let settle!: { resolve: (value: unknown) => void; reject: (error: unknown) => void };
  const slot = new Promise<unknown>((resolve, reject) => (settle = { resolve, reject }));
  slot.catch(() => undefined);
  entry.inflight = slot;
  runInBackground(async () => {
    if (entry.inflight === slot) entry.inflight = null;
    try {
      settle.resolve(await startLoad(entry));
    } catch (error) {
      if (swrEntries.get(entry.key) === entry) entry.freshUntil = Date.now() + RETRY_AFTER_FAILURE_MS;
      console.warn("[cache] background refresh failed", entry.key, error instanceof Error ? error.message : error);
      settle.reject(error);
    }
  });
}

export function cachedSwr<T>(key: string, options: SwrOptions, load: () => Promise<T>): Promise<T> {
  const now = Date.now();
  let entry = swrEntries.get(key);
  if (entry) {
    swrEntries.delete(key);
    swrEntries.set(key, entry);
  } else {
    while (swrEntries.size >= MAX_SWR_ENTRIES) swrEntries.delete(swrEntries.keys().next().value!);
    entry = { key, tags: [], freshMs: 0, maxStaleMs: 0, load, has: false, data: undefined, loadedAt: 0, freshUntil: 0, inflight: null, generation: 0, lastUsedAt: now };
    swrEntries.set(key, entry);
  }
  entry.tags = options.tags ?? [];
  entry.freshMs = options.freshMs;
  entry.maxStaleMs = Math.max(options.maxStaleMs, options.freshMs);
  entry.load = load;
  entry.lastUsedAt = now;
  if (entry.has && now < entry.freshUntil) return Promise.resolve(entry.data as T);
  if (entry.has && now - entry.loadedAt < entry.maxStaleMs) {
    // Past its TTL: reload now. Marked stale by a sync (freshUntil 0): at most every MIN_BACKGROUND_REFRESH_MS,
    // because the sync marks keys stale on every batch and refreshStale reloads them when the burst ends.
    if (entry.freshUntil !== 0 || now - entry.loadedAt >= MIN_BACKGROUND_REFRESH_MS) refreshInBackground(entry);
    return Promise.resolve(entry.data as T);
  }
  const current = entry;
  return startLoad(current).catch((error: unknown) => {
    if (!current.has && swrEntries.get(key) === current) swrEntries.delete(key);
    throw error;
  }) as Promise<T>;
}

/** Keep the values under `prefix` but make them stale (served at once, reloaded in the background or by refreshStale). */
export function markStale(prefix: string) {
  for (const entry of swrEntries.values()) {
    if (!entry.key.startsWith(prefix)) continue;
    entry.freshUntil = 0;
    entry.generation += 1;
  }
}

/**
 * Reload, one after another, every stale value under `prefix` that a reader asked for within `maxIdleMs`
 * (keys nobody reads any more are left to expire). Returns how many were reloaded. Failures keep the old value.
 */
export async function refreshStale(prefix: string, maxIdleMs = 2 * 60 * 60_000) {
  const now = Date.now();
  const due = [...swrEntries.values()].filter((entry) =>
    entry.key.startsWith(prefix) && entry.has && entry.freshUntil <= now && now - entry.lastUsedAt < maxIdleMs);
  let refreshed = 0;
  for (const entry of due) {
    if (swrEntries.get(entry.key) !== entry) continue;
    try {
      await (entry.inflight ?? startLoad(entry));
      refreshed += 1;
    } catch (error) {
      console.warn("[cache] refresh failed", entry.key, error instanceof Error ? error.message : error);
    }
  }
  return refreshed;
}

/** Drop every entry tagged with any of `tags` (loads still running included: they finish but are not kept). */
export function invalidateTags(tags: readonly string[]) {
  for (const [key, entry] of entries) if (entry.tags.some((tag) => tags.includes(tag))) entries.delete(key);
  for (const [key, entry] of swrEntries) if (entry.tags.some((tag) => tags.includes(tag))) swrEntries.delete(key);
}

/** Drop every entry whose key starts with `prefix` (everything when omitted). */
export function invalidatePrefix(prefix?: string) {
  for (const key of entries.keys()) if (!prefix || key.startsWith(prefix)) entries.delete(key);
  for (const key of swrEntries.keys()) if (!prefix || key.startsWith(prefix)) swrEntries.delete(key);
}

/** Stable cache key from a name and parameters (sorted, so the order of query params never matters). */
export function cacheKey(name: string, params: Record<string, unknown> = {}) {
  const parts = Object.keys(params)
    .sort()
    .filter((key) => params[key] !== undefined)
    .map((key) => `${key}=${JSON.stringify(params[key])}`);
  return `${name}?${parts.join("&")}`;
}
