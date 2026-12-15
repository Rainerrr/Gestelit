import { israelDate } from "@/lib/sales/dates";
import { cachedSwr, cacheKey } from "./ttl-cache";
import { APP_DATA_TAG } from "./write-invalidation";

/**
 * Short server cache for app-data reads that many screens and polls repeat (sales lists, dashboards, the bell).
 * (perf, Dec 2026)
 *
 * - Keys hold the viewer (id + team permission) whenever the answer depends on who asks, every request parameter,
 *   and the Israel day (so "today", "overdue" and period chips never cross midnight).
 * - Every app write drops these entries at once (lib/server/write-invalidation.ts): the writer, and everyone else,
 *   read the new rows on the very next request.
 * - What changes without an app write (BINA sync, floor progress, the clock) is bounded by freshMs: after it the
 *   value is still served once while ONE background reload runs; past maxStaleMs the reader waits.
 * - The route checks authorization BEFORE reading the cache, exactly as before; the cache never widens access.
 */
export const APP_CACHE_FRESH_MS = 30_000;
export const APP_CACHE_MAX_STALE_MS = 10 * 60_000;

export function cachedAppRead<T>(
  name: string,
  params: Record<string, unknown>,
  load: () => Promise<T>,
  options: { freshMs?: number; maxStaleMs?: number } = {},
): Promise<T> {
  return cachedSwr(
    cacheKey(`app:${name}`, { ...params, day: israelDate() }),
    { freshMs: options.freshMs ?? APP_CACHE_FRESH_MS, maxStaleMs: options.maxStaleMs ?? APP_CACHE_MAX_STALE_MS, tags: [APP_DATA_TAG] },
    load,
  );
}

/** URLSearchParams as a plain object for a cache key (repeated keys keep every value, in order). */
export function searchParamsKey(params: URLSearchParams) {
  const out: Record<string, string | string[]> = {};
  for (const key of [...new Set(params.keys())]) {
    const values = params.getAll(key);
    out[key] = values.length === 1 ? values[0] : values;
  }
  return out;
}
