import { previousWeek } from "@/lib/bina/weekly";
import { fetchAdminDashboardCached } from "@/lib/data/admin-home-dashboard";
import { fetchProcurementDataCheck } from "@/lib/data/operations";
import { israelToday } from "@/lib/procurement/range";
import { createServiceSupabase } from "@/lib/supabase/client";
import { markBinaStale, refreshStaleBina } from "./bina-cache";
import { markStale } from "./ttl-cache";
import { fetchBinaSyncStatusCached, fetchBinaWeeklyCached, fetchIncomingWorkOrdersCached } from "./bina-reads";

/**
 * Cache warm-up and the end of a BINA sync burst (perf, Dec 2026).
 *
 * 14 Dec 10:33 UTC: right after a deploy the in-memory caches were empty and the admin home fired ~17 requests at
 * once; each missed, all of them queried the database together and most took 12-20 s (some hit the 8 s statement
 * timeout). Now:
 * - warmServerCaches() runs once at server start (instrumentation.ts), loading the hot BINA keys ONE AFTER ANOTHER,
 *   with the same keys the routes build, before the first users arrive;
 * - noteBinaSyncChange() is called by POST /api/bina/sync whenever a batch changed rows: the cached BINA values are
 *   marked stale (still served), and BINA_SYNC_SETTLE_MS after the last changing batch the burst is considered over:
 *   the precomputed data-quality rows are recomputed and every stale value read recently is reloaded, one by one.
 * Every step only logs on failure; readers never depend on it (a missing value is loaded on demand as before).
 */
export const BINA_SYNC_SETTLE_MS = 45_000;

type State = { timer: ReturnType<typeof setTimeout> | null; running: boolean; again: boolean; booted: boolean };
const state = ((globalThis as { __gestelitWarmup?: State }).__gestelitWarmup ??= { timer: null, running: false, again: false, booted: false });

const israelDayMinus = (days: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" })
    .format(new Date(Date.now() - days * 86_400_000));

async function step(name: string, run: () => Promise<unknown>) {
  const started = Date.now();
  try {
    await run();
    return { name, ok: true, ms: Date.now() - started };
  } catch (error) {
    console.warn(`[warmup] ${name} failed`, error instanceof Error ? error.message : error);
    return { name, ok: false, ms: Date.now() - started };
  }
}

/** Precomputed BINA rows that are rebuilt per sync rather than kept by triggers. */
async function refreshBinaPrecomputed() {
  const { error } = await createServiceSupabase().rpc("refresh_bina_data_quality");
  if (error) throw new Error(error.message);
}

/** The keys the admin home, the sync chip and the BINA screens read first, with the routes' exact parameters. */
export async function warmServerCaches() {
  const week = previousWeek();
  const today = israelToday();
  const steps = [
    await step("sync-status", () => fetchBinaSyncStatusCached()),
    await step("admin-dashboard:month", () => fetchAdminDashboardCached({ period: "month" })),
    await step("procurement-check:7d", () => fetchProcurementDataCheck({ from: israelDayMinus(6), to: today })),
    await step("procurement-check:default", () => fetchProcurementDataCheck({})),
    await step("work-orders:incoming", () => fetchIncomingWorkOrdersCached({ search: null, limit: 50, offset: 0, history: false, openOnly: true })),
    await step("weekly:this", () => fetchBinaWeeklyCached(week.end)),
    await step("weekly:previous", () => fetchBinaWeeklyCached(week.start)),
  ];
  return steps;
}

/** Server start: warm once, a few seconds after boot (never in tests, never twice). CACHE_WARMUP=0 turns it off. */
export function scheduleBootWarmup(delayMs = 3_000) {
  if (state.booted || process.env.CACHE_WARMUP === "0" || process.env.NODE_ENV === "test") return;
  state.booted = true;
  const timer = setTimeout(async () => {
    const started = Date.now();
    const data = await step("bina-precomputed", refreshBinaPrecomputed);
    const steps = await warmServerCaches();
    console.info(`[warmup] boot ${Date.now() - started} ms`, JSON.stringify([data, ...steps]));
  }, delayMs);
  timer.unref?.();
}

async function settleAfterSync() {
  if (state.running) {
    state.again = true;
    return;
  }
  state.running = true;
  try {
    const started = Date.now();
    const data = await step("bina-precomputed", refreshBinaPrecomputed);
    // The data-quality rows changed under the sync status: reload it with the rest.
    markBinaStale("bina:sync-status");
    const reloaded = await refreshStaleBina();
    console.info(`[warmup] after BINA sync ${Date.now() - started} ms`, JSON.stringify({ data, reloaded }));
  } finally {
    state.running = false;
    if (state.again) {
      state.again = false;
      noteBinaSyncChange();
    }
  }
}

/** A sync batch changed BINA rows: keep serving cached values (now stale), reload them once the burst settles. */
export function noteBinaSyncChange(settleMs = BINA_SYNC_SETTLE_MS) {
  markBinaStale();
  // Cached app reads (sales lists) join BINA customers, invoices and orders: stale too, reloaded when next read.
  markStale("app:");
  if (state.timer) clearTimeout(state.timer);
  state.timer = setTimeout(() => {
    state.timer = null;
    void settleAfterSync();
  }, settleMs);
  state.timer.unref?.();
}
