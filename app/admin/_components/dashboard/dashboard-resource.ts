import { isIsoDay, israelToday, rangeFromParams, rangeQuery } from "@/lib/dashboard/period";
import { normalizeDashboard, type AdminDashboard } from "@/lib/dashboard/types";
import { getJson } from "../home/use-source";

/**
 * The dashboard's one data source: its cache key (useSource namespaces it "home:") and loader, shared by the page and
 * the nav prefetch (lib/nav/prefetch-routes.ts) so a hovered or idle-warmed /admin opens with its numbers.
 */
export const dashboardSourceKey = (query: string) => `dashboard:${query}`;

/** The query of /admin with no period in the URL (this month). */
export const defaultDashboardQuery = () => rangeQuery(rangeFromParams(null, israelToday()));

// The route already normalizes; normalizing again here keeps a partial or older payload from crashing a widget.
export const loadDashboard = (query: string) => async (signal: AbortSignal): Promise<AdminDashboard> => {
  const raw = await getJson<Partial<AdminDashboard>>(`/api/admin/dashboard/summary${query ? `?${query}` : ""}`, signal);
  const fallback = rangeFromParams(new URLSearchParams(query), israelToday());
  return normalizeDashboard(raw, raw.range && isIsoDay(raw.range.from) ? raw.range : fallback);
};
