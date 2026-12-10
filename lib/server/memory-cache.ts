import { cached, invalidatePrefix } from "./ttl-cache";

/**
 * Bounded per-process cache. Coalesce concurrent reads; never retain failures.
 * Kept for its callers; it is the same store as lib/server/ttl-cache.ts (one LRU bound, one invalidation path).
 */
export function cachedFor<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  return cached(key, { ttlMs }, load);
}
/** Drop entries by key prefix ("bina:" after a BINA sync); everything when omitted. */
export function clearMemoryCache(prefix?: string) {
  invalidatePrefix(prefix);
}
