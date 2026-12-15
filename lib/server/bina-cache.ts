import { cachedSwr, cacheKey, invalidatePrefix, markStale, refreshStale } from "./ttl-cache";

/**
 * Server cache for reads that come only from BINA data (perf, Dec 2026).
 *
 * BINA rows change only when the hourly push sync lands (POST /api/bina/sync, ~90 batches over ~12 minutes). So
 * these reads are served from memory, stale-while-revalidate (lib/server/ttl-cache.ts cachedSwr):
 * - one database query per key at a time, whoever asks;
 * - when a sync batch changes rows, every "bina:" value is marked stale, NOT dropped: readers keep getting the
 *   previous answer at once, and when the burst ends (no changing batch for BINA_SYNC_SETTLE_MS) the values that
 *   were read recently are reloaded one after another (afterBinaSync). Nobody waits on a cold query because a sync
 *   happened, and the database never sees a burst of them;
 * - BINA_CACHE_TTL_MS is the safety net (a change that arrives another way, or a second instance): after it a value
 *   is reloaded in the background while still served; after BINA_CACHE_MAX_STALE_MS a reader waits.
 * - server start warms the hot keys (lib/server/warmup.ts), so a deploy does not send every first reader to the
 *   database at once.
 *
 * Keys hold every parameter of the read. These reads are the same for every role that may open them (the route
 * checks the role before reading), so the key never holds the user. In-app writes that feed one of these reads
 * (supplier roles, import files, supplier capabilities → procurement) DROP their prefix in the write route, so the
 * writer's next read waits for the new rows.
 */
export const BINA_CACHE_TTL_MS = 10 * 60_000;
export const BINA_CACHE_MAX_STALE_MS = 24 * 60 * 60_000;

export function cachedBina<T>(
  name: string,
  params: Record<string, unknown>,
  load: () => Promise<T>,
  ttlMs = BINA_CACHE_TTL_MS,
  maxStaleMs = BINA_CACHE_MAX_STALE_MS,
): Promise<T> {
  return cachedSwr(cacheKey(`bina:${name}`, params), { freshMs: ttlMs, maxStaleMs, tags: ["bina"] }, load);
}

/** An in-app write: DROP the cached reads under `prefix` (the writer's next read waits for fresh rows). */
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

/** A sync batch changed BINA rows: keep serving the cached values, mark them stale. */
export function markBinaStale(prefix = "bina:") {
  markStale(prefix);
}

/** Reload, one at a time, the stale "bina:" values readers asked for recently. */
export function refreshStaleBina() {
  return refreshStale("bina:");
}

/** cachedBina for callers that build their own "bina:" key. */
export function cachedBinaKey<T>(key: string, load: () => Promise<T>, ttlMs = BINA_CACHE_TTL_MS, maxStaleMs = BINA_CACHE_MAX_STALE_MS): Promise<T> {
  if (!key.startsWith("bina:")) throw new Error("BINA_CACHE_KEY");
  return cachedSwr(key, { freshMs: ttlMs, maxStaleMs, tags: ["bina"] }, load);
}
