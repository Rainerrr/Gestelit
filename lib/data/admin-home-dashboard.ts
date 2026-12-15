import { createServiceSupabase } from "@/lib/supabase/client";
import { dashboardRange, israelToday, type DashboardPeriod } from "@/lib/dashboard/period";
import { normalizeDashboard, type AdminDashboard } from "@/lib/dashboard/types";
import { cachedBina } from "@/lib/server/bina-cache";

/**
 * The admin home dashboard (/admin) in ONE database round trip: public.get_admin_dashboard reads the stored BINA
 * projections, the materialized procurement mart and the app tables and returns every figure, series and list.
 * Keep this the single entry point (a cache layer wraps it by its params); the period rule lives in
 * lib/dashboard/period.ts so the page, this function and the tests agree.
 */
export type AdminDashboardParams = { period: DashboardPeriod; from?: string | null; to?: string | null; now?: Date };

export async function fetchAdminDashboard(params: AdminDashboardParams): Promise<AdminDashboard> {
  const today = israelToday(params.now ?? new Date());
  const custom = params.period === "custom" ? { from: params.from, to: params.to } : null;
  const range = dashboardRange(params.period, today, custom);
  const supabase = createServiceSupabase();
  const { data, error } = await supabase.rpc("get_admin_dashboard", {
    p_from: range.from,
    p_to: range.to,
    p_prev_from: range.prevFrom,
    p_prev_to: range.prevTo,
  });
  if (error) throw new Error(`ADMIN_DASHBOARD_FAILED: ${error.message}`);
  return normalizeDashboard(data, range);
}

/**
 * TTL of the cached dashboard. Its BINA and procurement parts change only with a sync (which clears every "bina:"
 * key at once), but its "needs attention" part reads app tables (late jobs, open malfunctions, follow-ups) that the
 * floor and the sales reps change all day, from many routes. 30 s bounds that: never misleadingly stale, while
 * back-and-forth navigation, the hover prefetch and several open tabs share one database call.
 */
export const ADMIN_DASHBOARD_TTL_MS = 30_000;
/**
 * Stale-while-revalidate bound: within 2 minutes of the last load a reader gets the stored dashboard at once and it
 * is reloaded in the background; older, the reader waits for a fresh one (the app-table part must not lag more).
 */
export const ADMIN_DASHBOARD_MAX_STALE_MS = 2 * 60_000;

/** fetchAdminDashboard through the server cache (perf, Dec 2026). The key holds the period, the range and the day. */
export function fetchAdminDashboardCached(params: Omit<AdminDashboardParams, "now">): Promise<AdminDashboard> {
  const today = israelToday();
  const custom = params.period === "custom" ? { from: params.from ?? null, to: params.to ?? null } : { from: null, to: null };
  return cachedBina("admin-dashboard", { period: params.period, ...custom, today }, () => fetchAdminDashboard(params), ADMIN_DASHBOARD_TTL_MS, ADMIN_DASHBOARD_MAX_STALE_MS);
}
