import { withReadDeadline } from "./read-deadline";

/**
 * Client data cache (perf, Dec 2026): stale-while-revalidate for every read hook of the portal.
 *
 * Why home-grown and not `swr`: the existing hooks each have their own contract (useJson's Hebrew error text,
 * useSalesResource's SalesApiError + sales:invalidate + focus refetch, the היום board's per-section polling and
 * 401/403 "forbidden"). A ~250-line store keeps those contracts byte for byte, adds no dependency, and lets one place
 * own the safety rules below.
 *
 * Model
 * - One Map in memory, shared across client navigations (module scope). A key is either a resource ("json:/api/…",
 *   "sales:today:jobs:team", "home:production") or a raw GET ("url:/api/…", used by prefetch and to dedupe
 *   identical GETs between the page, the nav badges and the top bar).
 * - `load(key, loader)` dedupes: while a load for the key runs, every caller shares it.
 * - Hooks show what the Map holds at once and revalidate in the background (see use-cached.ts).
 *
 * Safety
 * - Owner: the cache belongs to one signed-in account and access version. A change clears memory and sessionStorage.
 * - Writes: every successful non-GET request to this origin's /api (except the read-only AI/transcribe POSTs) drops
 *   every cached entry no component shows right now, and marks the shown ones stale (they are dropped when their
 *   component unmounts; the page that wrote refetches them as it always did). So no screen opens with data from
 *   before a write. The result of a read that crossed a write is discarded from the cache.
 * - Persisted to sessionStorage (this tab only, cleared on sign-out / user change), so a reload shows the last data
 *   while it revalidates. Every storage call is in try/catch; the cache works without storage.
 */

type Loader<T> = (signal: AbortSignal) => Promise<T>;

export type CacheEntry = {
  data?: unknown;
  error?: unknown;
  /** When `data` arrived (ms). 0 = never. */
  updatedAt: number;
  /** A load is running. */
  pending: boolean;
  /** Must be revalidated before it is trusted (a write happened, or it came from storage). */
  stale: boolean;
  /** Filled by a prefetch (not yet read by a page). */
  prefetched?: boolean;
};

type Internal = {
  snapshot: CacheEntry;
  promise: Promise<unknown> | null;
  /** Bumped on every forced load: an older load never overwrites a newer one. */
  generation: number;
  revision: number;
};

const EMPTY: CacheEntry = Object.freeze({ updatedAt: 0, pending: false, stale: false }) as CacheEntry;

const entries = new Map<string, Internal>();
const listeners = new Map<string, Set<() => void>>();
let owner: string | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let cacheVersion = 0;
let controller = typeof AbortController === "undefined" ? null : new AbortController();

const STORAGE_KEY = "gestelit:data-cache:v1";
const PERSIST_MAX_ENTRY_CHARS = 300_000;
const PERSIST_MAX_TOTAL_CHARS = 2_500_000;
const MAX_MEMORY_ENTRIES = 240;
const PERSIST_MAX_AGE_MS = 6 * 60 * 60_000;

/* ---------- Subscription ---------- */

function emit(key: string) {
  listeners.get(key)?.forEach((listener) => listener());
}

function update(key: string, patch: Partial<CacheEntry>) {
  const internal = entries.get(key) ?? { snapshot: EMPTY, promise: null, generation: 0, revision: 0 };
  internal.snapshot = { ...internal.snapshot, ...patch };
  entries.set(key, internal);
  emit(key);
  schedulePersist();
}

export function subscribe(key: string, listener: () => void) {
  let set = listeners.get(key);
  if (!set) listeners.set(key, (set = new Set()));
  set.add(listener);
  return () => {
    set!.delete(listener);
    if (set!.size) return;
    listeners.delete(key);
    // Shown while a write happened: never offer it to the next screen.
    if (entries.get(key)?.snapshot.stale && !entries.get(key)?.promise) entries.delete(key);
  };
}

export const isShown = (key: string) => (listeners.get(key)?.size ?? 0) > 0;

export function peek(key: string): CacheEntry {
  return entries.get(key)?.snapshot ?? EMPTY;
}

/* ---------- Loading ---------- */

/**
 * Load `key` (deduped). `force` starts a new request even while one runs (retry, after a write); the newest one wins.
 * Errors are stored for the hooks (never replacing data) and rethrown to the caller.
 */
export function load<T>(key: string, loader: Loader<T>, options: { force?: boolean; prefetch?: boolean } = {}): Promise<T> {
  const existing = entries.get(key);
  if (existing?.promise && !options.force) return existing.promise as Promise<T>;
  const internal: Internal = existing ?? { snapshot: EMPTY, promise: null, generation: 0, revision: 0 };
  if (!existing && entries.size >= MAX_MEMORY_ENTRIES) {
    // Keep mounted resources and shared requests in flight. Prefer dropping cold filter/URL entries.
    for (const [candidate, entry] of entries) {
      if (!entry.promise && !isShown(candidate)) entries.delete(candidate);
      if (entries.size < MAX_MEMORY_ENTRIES) break;
    }
  }
  entries.set(key, internal);
  const generation = ++internal.generation;
  const startedRevision = internal.revision;
  const promise = withReadDeadline(loader, { signal: controller?.signal })
    .then(
      (data) => {
        const current = entries.get(key);
        if (current === internal && current.generation === generation) {
          current.promise = null;
          if (current.revision !== startedRevision) {
            update(key, { pending: false });
          } else {
            update(key, { data, error: undefined, updatedAt: Date.now(), pending: false, stale: false, prefetched: Boolean(options.prefetch) });
          }
        }
        return data;
      },
      (error: unknown) => {
        const current = entries.get(key);
        if (current === internal && current.generation === generation) {
          current.promise = null;
          if (current.revision !== startedRevision) update(key, { pending: false });
          else if (current.snapshot.updatedAt || isShown(key)) {
            const status = error && typeof error === "object" && "status" in error ? error.status : null;
            const denied = status === 401 || status === 403;
            update(key, denied ? { data: undefined, updatedAt: 0, error, pending: false } : { error, pending: false });
          }
          else entries.delete(key);
        }
        throw error;
      },
    );
  internal.promise = promise;
  if (!internal.snapshot.pending) update(key, { pending: true });
  return promise;
}

/**
 * A raw JSON GET shared by everyone asking for the same URL within `maxAgeMs` (dedupe + prefetch hits).
 * `fetcher` turns the response into data or throws (each caller keeps its own error type).
 */
export function sharedGet<T>(url: string, fetcher: (url: string, signal: AbortSignal) => Promise<T>, maxAgeMs = 2_000): Promise<T> {
  const key = `url:${url}`;
  const entry = peek(key);
  const age = Date.now() - entry.updatedAt;
  const window = entry.prefetched ? Math.max(maxAgeMs, PREFETCH_HIT_MS) : maxAgeMs;
  if (entry.updatedAt && !entry.stale && age <= window && entry.data !== undefined && !entry.pending) {
    if (entry.prefetched) update(key, { prefetched: false });
    return Promise.resolve(entry.data as T);
  }
  return load(key, (signal) => fetcher(url, signal));
}

/**
 * The caller's own abort for a shared request: the shared request keeps running for the others (and fills the
 * cache), but this caller gets an AbortError as soon as its signal aborts, exactly like an aborted fetch.
 */
export function abortable<T>(promise: Promise<T>, signal: AbortSignal | null | undefined): Promise<T> {
  if (!signal) return promise;
  const abortError = () => new DOMException("The operation was aborted.", "AbortError");
  if (signal.aborted) {
    // The shared promise can still reject after this caller leaves.
    void promise.catch(() => undefined);
    return Promise.reject(abortError());
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

/** How long a prefetched GET may answer the page's first read. */
export const PREFETCH_HIT_MS = 45_000;

/* ---------- Invalidation ---------- */

/** Drop matching entries nobody shows; mark the shown ones stale (their hooks revalidate). */
export function invalidate(match: (key: string) => boolean = () => true) {
  for (const key of [...entries.keys()]) {
    if (!match(key)) continue;
    const entry = entries.get(key);
    if (entry && isShown(key)) {
      entry.revision += 1;
      update(key, { stale: true, error: undefined });
    } else entries.delete(key);
  }
  schedulePersist();
}

/** Called after every successful write (see installWriteInvalidation). */
export function invalidateAfterWrite() {
  invalidate();
}

const clearHooks = new Set<() => void>();
/** Module-level memories elsewhere (last nav badges, last BINA time) forget too when the cache is cleared. */
export function onClientCacheClear(hook: () => void) {
  clearHooks.add(hook);
}

/** Sign-out, user change: forget everything, abort what runs. */
export function clearClientCache() {
  cacheVersion += 1;
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = null;
  controller?.abort();
  controller = typeof AbortController === "undefined" ? null : new AbortController();
  for (const key of [...entries.keys()]) {
    entries.delete(key);
    emit(key);
  }
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage blocked: nothing persisted.
  }
  // After the Map is empty, so a memory that reloads at once (the sales session) is not wiped with the rest.
  clearHooks.forEach((hook) => {
    try {
      hook();
    } catch {
      // A memory that fails to clear must not stop the rest.
    }
  });
}

/**
 * The signed-in user (PortalContext). A different user than the cache's owner, or null (signed out), clears the
 * cache. The first owner of a tab adopts what this tab persisted for the same user.
 */
export function setCacheOwner(scope: string | null) {
  if (scope === owner) return;
  const previous = owner;
  owner = scope;
  if (previous !== null || scope === null) {
    clearClientCache();
    return;
  }
  hydrate(scope);
}

export const cacheOwner = () => owner;
export const clientCacheVersion = () => cacheVersion;

/* ---------- sessionStorage ---------- */

type Persisted = { owner: string; at: number; entries: Array<[string, { data: unknown; updatedAt: number }]> };

function hydrate(userId: string) {
  let parsed: Persisted | null = null;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    parsed = raw ? (JSON.parse(raw) as Persisted) : null;
  } catch {
    parsed = null;
  }
  if (!parsed || parsed.owner !== userId || !Array.isArray(parsed.entries)) {
    try {
      window.sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
    return;
  }
  const now = Date.now();
  for (const [key, value] of parsed.entries) {
    if (entries.has(key) || !value || now - value.updatedAt > PERSIST_MAX_AGE_MS) continue;
    // Stale: shown at once, revalidated before anything relies on it.
    entries.set(key, { snapshot: { data: value.data, updatedAt: value.updatedAt, pending: false, stale: true }, promise: null, generation: 0, revision: 0 });
    emit(key);
  }
}

function schedulePersist() {
  if (typeof window === "undefined" || persistTimer || !owner) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    persist();
  }, 1_000);
}

/** Only plain JSON survives a reload unchanged (a Map, Set, Date or class instance would come back as something else). */
function isPlainJson(value: unknown, depth = 0): boolean {
  if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") return true;
  if (depth > 12 || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.every((item) => isPlainJson(item, depth + 1));
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  return Object.values(value as Record<string, unknown>).every((item) => item === undefined || isPlainJson(item, depth + 1));
}

function persist() {
  if (!owner) return;
  const now = Date.now();
  const out: Persisted["entries"] = [];
  let total = 0;
  // Newest first, resources only (raw GETs are a dedupe layer, not what a screen shows).
  const candidates = [...entries.entries()]
    .filter(([key, value]) => !key.startsWith("url:") && value.snapshot.data !== undefined && !value.snapshot.stale && now - value.snapshot.updatedAt < PERSIST_MAX_AGE_MS)
    .sort((a, b) => b[1].snapshot.updatedAt - a[1].snapshot.updatedAt);
  for (const [key, value] of candidates) {
    let text: string;
    try {
      text = JSON.stringify(value.snapshot.data);
    } catch {
      continue;
    }
    if (text.length > PERSIST_MAX_ENTRY_CHARS || total + text.length > PERSIST_MAX_TOTAL_CHARS) continue;
    if (!isPlainJson(value.snapshot.data)) continue;
    total += text.length;
    out.push([key, { data: value.snapshot.data, updatedAt: value.snapshot.updatedAt }]);
  }
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ owner, at: now, entries: out } satisfies Persisted));
  } catch {
    // Quota or blocked storage: memory still works.
  }
}

/* ---------- Write detection ---------- */

/** POSTs that only read or talk to the model: they never change what a screen shows. */
const READ_ONLY_WRITES = [
  /^\/api\/admin\/ai\/chat$/,
  /^\/api\/chat(\/|$)/,
  /^\/api\/sales\/ai(\/|$)/,
  /^\/api\/sales\/summarize$/,
  /^\/api\/sales\/transcribe$/,
  /^\/api\/auth\/session$/,
];

let writeHookInstalled = false;

/**
 * Wraps window.fetch once: after a successful non-GET to this origin's /api, `invalidateAfterWrite()`.
 * It never changes the request or the response.
 */
export function installWriteInvalidation() {
  if (writeHookInstalled || typeof window === "undefined" || typeof window.fetch !== "function") return;
  writeHookInstalled = true;
  const original = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await original(input, init);
    try {
      const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
      if (method !== "GET" && method !== "HEAD" && response.ok) {
        const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, window.location.href);
        if (url.origin === window.location.origin && url.pathname.startsWith("/api/") && !READ_ONLY_WRITES.some((pattern) => pattern.test(url.pathname)))
          invalidateAfterWrite();
      }
    } catch {
      // Never break a request over cache bookkeeping.
    }
    return response;
  };
}

/** Test hook. */
export function resetClientCacheForTests() {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = null;
  entries.clear();
  listeners.clear();
  owner = null;
  cacheVersion += 1;
}
