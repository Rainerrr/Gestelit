import { cached, cacheKey, invalidatePrefix } from "./ttl-cache";

/**
 * Server cache for reads that come only from BINA data (perf, Dec 2026).
 *
 * BINA rows change only when the hourly push sync lands (POST /api/bina/sync), and that route clears every "bina:"
 * key as soon as a table actually changed and again after the procurement lines are rebuilt. So these reads can be
 * served from memory between syncs. The TTL is only the safety net: it bounds staleness if a change ever arrives
 * another way, or on a second instance (an invalidation reaches only the instance that ran the sync).
 *
 * Keys hold every parameter of the read. These reads are the same for every role that may open them (the route
 * checks the role before reading), so the key never holds the user. In-app writes that feed one of these reads
 * (supplier roles, import files, supplier capabilities → procurement) clear their prefix in the write route.
 */
export const BINA_CACHE_TTL_MS = 10 * 60_000;

export function cachedBina<T>(name: string, params: Record<string, unknown>, load: () => Promise<T>, ttlMs = BINA_CACHE_TTL_MS): Promise<T> {
  return cached(cacheKey(`bina:${name}`, params), { ttlMs, tags: ["bina"] }, load);
}

/** After a BINA sync (or an in-app write to what procurement reads): drop the cached reads under `prefix`. */
export function invalidateBinaCache(prefix = "bina:") {
  invalidatePrefix(prefix);
}

/**
 * An in-app write that feeds procurement (supplier roles, import files / landed costs, supplier capabilities): drop
 * the procurement analysis, the paper analysis (it classifies the same supplier lines) and the admin dashboard.
 */
export function invalidateProcurementReads() {
  invalidatePrefix("bina:procurement");
  invalidatePrefix("bina:paper");
  invalidatePrefix("bina:admin-dashboard");
}
