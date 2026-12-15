import { BINA_OPERATIONAL_START } from "@/lib/bina/operational-scope";
import { fetchBinaSyncStatus, fetchBinaWorkOrders } from "@/lib/data/bina";
import { fetchBinaWeekly } from "@/lib/data/bina-weekly";
import { israelDate } from "@/lib/manufacturing/overview";
import { cachedBina, cachedBinaKey, invalidateBinaCache } from "./bina-cache";

/**
 * Cached BINA reads shared by their routes and the cache warm-up (lib/server/warmup.ts), so both build the same key.
 * (perf, Dec 2026)
 */

/** Sync screen / freshness chip. Freshness ages by the minute, so values are reloaded after a minute. */
export const SYNC_STATUS_TTL_MS = 60_000;
export function fetchBinaSyncStatusCached() {
  return cachedBinaKey("bina:sync-status", fetchBinaSyncStatus, SYNC_STATUS_TTL_MS, 30 * 60_000);
}

/** Weekly BINA snapshot. No start = the current week, so the Israel day is part of the key. */
export function fetchBinaWeeklyCached(start?: string) {
  return cachedBina("weekly", { start: start ?? null, today: start ? null : israelDate() }, () => fetchBinaWeekly(start));
}

/**
 * Orders not yet released to the floor (GET /api/admin/bina/work-orders?incoming=true). BINA rows plus "has a
 * Gestelit job": a release through the app drops this prefix (invalidateIncomingWorkOrders); a job created any other
 * way leaves the list within INCOMING_TTL_MS (reloaded in the background) and never later than INCOMING_MAX_STALE_MS.
 */
export const INCOMING_TTL_MS = 60_000;
export const INCOMING_MAX_STALE_MS = 10 * 60_000;
export type IncomingWorkOrdersParams = { search: string | null; limit: number; offset: number; history: boolean; openOnly: boolean };

export function fetchIncomingWorkOrdersCached(params: IncomingWorkOrdersParams) {
  return cachedBina("work-orders-incoming", { ...params }, () => fetchBinaWorkOrders({
    search: params.search,
    limit: params.limit,
    offset: params.offset,
    dateFrom: params.history ? undefined : BINA_OPERATIONAL_START,
    incomingOnly: true,
    openOnly: params.openOnly,
  }), INCOMING_TTL_MS, INCOMING_MAX_STALE_MS);
}

export function invalidateIncomingWorkOrders() {
  invalidateBinaCache("bina:work-orders-incoming");
}
