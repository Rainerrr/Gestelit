"use client";

import { useCallback, useMemo, useState } from "react";
import { SalesApiError, useSalesResource } from "@/lib/sales/fetcher";
import { activityKey, listActivities, type ActivityFilters, type ActivityList, type ActivityView } from "@/lib/sales/data/activity";
import type { ActivityScope } from "@/lib/sales/labels";
import { getTeamSummary, teamSummaryKey } from "@/lib/sales/data/team";
import { activitySchema, PAGE_SIZE, toAdapterFilters, type ActivityValues } from "./activity-filters";

/**
 * Package-local data hooks for the activity page (spec §3.2 rule: views fetch through lib/sales/data/* or adapters
 * inside their own folder). Desktop uses one page per URL `page`; the phone list appends pages on "טען עוד".
 */

export type ActivityFeed = {
  rows: ActivityView[];
  total: number;
  /** Response of the first (or current) page: summary, capabilities, period. */
  list: ActivityList | undefined;
  loading: boolean;
  refreshing: boolean;
  error: SalesApiError | null;
  refetch: () => void;
  /** Retries what failed: the first page, or the page "טען עוד" asked for. */
  retry: () => void;
  /** Phone only: pages loaded so far (1-based). */
  loadedPages: number;
  loadMore: () => void;
  loadingMore: boolean;
};

type Extra = { baseKey: string; pages: ActivityView[][]; loading: boolean; error: SalesApiError | null };

/**
 * `filters` null = not ready (session still loading). `append` = phone list mode: page 1 comes from the resource
 * (refetch on focus/invalidate), later pages are appended and reset whenever the filters change.
 */
/** The feed request of one page: its cache key and loader (shared with the nav prefetch). */
export function activityFeedResource(filters: ActivityFilters, page: number) {
  const request = { ...filters, page, pageSize: PAGE_SIZE };
  return [activityKey(request), (signal: AbortSignal) => listActivities(request, signal)] as const;
}

/** What פעילות loads on open with no filters in the URL (the default scope of the role, this week). */
export function defaultActivityResource(isManager: boolean) {
  const scope = activitySchema(isManager).scope.default as ActivityScope;
  return activityFeedResource(toAdapterFilters({} as ActivityValues, scope, false), 1);
}

export function useActivityFeed(filters: ActivityFilters | null, options: { page: number; append: boolean }): ActivityFeed {
  const page = options.append ? 1 : Math.max(1, options.page);
  const [key, loader] = filters ? activityFeedResource(filters, page) : [null, async () => undefined as unknown as ActivityList];
  const resource = useSalesResource<ActivityList>(key, loader);

  const baseKey = filters ? activityKey({ ...filters, pageSize: PAGE_SIZE }) : "";
  const [extra, setExtra] = useState<Extra>({ baseKey, pages: [], loading: false, error: null });
  // Filters changed: drop the appended pages (derived-state reset during render, no effect).
  const current = extra.baseKey === baseKey ? extra : { baseKey, pages: [], loading: false, error: null };
  if (current !== extra) setExtra(current);

  const loadMore = useCallback(() => {
    if (!filters || current.loading) return;
    const nextPage = current.pages.length + 2;
    setExtra((prev) => ({ ...prev, loading: true, error: null }));
    listActivities({ ...filters, page: nextPage, pageSize: PAGE_SIZE, summary: false }).then(
      (result) => setExtra((prev) => (prev.baseKey === baseKey ? { ...prev, pages: [...prev.pages, result.rows], loading: false } : prev)),
      (error: unknown) => setExtra((prev) => (prev.baseKey === baseKey
        ? { ...prev, loading: false, error: error instanceof SalesApiError ? error : new SalesApiError(0, "REQUEST_FAILED") }
        : prev)),
    );
  }, [filters, current.loading, current.pages.length, baseKey]);

  const rows = useMemo(() => {
    const first = resource.data?.rows ?? [];
    if (!options.append || current.pages.length === 0) return first;
    const seen = new Set(first.map((row) => row.id));
    const out = [...first];
    for (const pageRows of current.pages)
      for (const row of pageRows) {
        if (seen.has(row.id)) continue;
        seen.add(row.id);
        out.push(row);
      }
    return out;
  }, [resource.data, options.append, current.pages]);

  return {
    rows,
    total: resource.data?.total ?? 0,
    list: resource.data,
    loading: resource.loading,
    refreshing: resource.refreshing,
    error: resource.error ?? (options.append ? current.error : null),
    refetch: resource.refetch,
    retry: resource.error || !current.error ? resource.refetch : loadMore,
    loadedPages: 1 + (options.append ? current.pages.length : 0),
    loadMore,
    loadingMore: current.loading,
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type PersonOption = { id: string; name: string };

/**
 * People for the filter sheet and chip labels.
 * - loggers: who logged in the current scope, period and customer (summary.byLogger of a 1-row request). The other
 *   sheet filters (type, status, outcome, due, owner, logger) and search are left out so the list stays stable while
 *   filters change. Fetched while the sheet is open or a logger filter is set (chip names).
 * - owners (managers only): every active rep from team/summary, fetched while the sheet is open or a logger/owner
 *   filter is set; it also names a deep-linked logger whose result is empty.
 * - names: id → name from everything on screen, so chips read "רושם: רוני" right after a deep link.
 */
export function usePeople({ filters, sheetOpen, isManager, list, needOwnerNames, needLoggerNames }: {
  filters: ActivityFilters | null;
  sheetOpen: boolean;
  isManager: boolean;
  list: ActivityList | undefined;
  needOwnerNames: boolean;
  needLoggerNames: boolean;
}) {
  const wantLoggers = sheetOpen || needLoggerNames;
  const optionsRequest: ActivityFilters | null = filters && wantLoggers && filters.scope !== "mine"
    ? { scope: filters.scope, period: filters.period, from: filters.from, to: filters.to, client: filters.client, pageSize: 1 }
    : null;
  const loggerResource = useSalesResource<ActivityList>(
    optionsRequest ? `logger-options:${activityKey(optionsRequest)}` : null,
    (signal) => listActivities(optionsRequest ?? {}, signal),
  );
  const teamParams = { period: "month" as const };
  const teamResource = useSalesResource(
    isManager && (sheetOpen || needOwnerNames || needLoggerNames) ? teamSummaryKey(teamParams) : null,
    (signal) => getTeamSummary(teamParams, signal),
  );

  return useMemo(() => {
    const names = new Map<string, string>();
    const loggers: PersonOption[] = [];
    const owners: PersonOption[] = [];
    for (const row of list?.rows ?? []) {
      if (row.loggerId && row.loggerName && row.loggerName !== "—") names.set(row.loggerId, row.loggerName);
      if (row.ownerId && row.ownerName) names.set(row.ownerId, row.ownerName);
    }
    for (const [id, entry] of Object.entries(list?.summary.byLogger ?? {})) if (entry.name && entry.name !== "—") names.set(id, entry.name);
    for (const [id, entry] of Object.entries(loggerResource.data?.summary.byLogger ?? {})) {
      // Keys fall back to the name when a legacy row has no logger id; only real ids can be filtered on.
      if (!entry.name || entry.name === "—" || !UUID.test(id)) continue;
      names.set(id, entry.name);
      loggers.push({ id, name: entry.name });
    }
    for (const rep of teamResource.data?.reps ?? []) {
      if (!rep.sales_user_id) continue;
      names.set(rep.sales_user_id, rep.name);
      owners.push({ id: rep.sales_user_id, name: rep.name });
    }
    return {
      names,
      loggers,
      owners,
      loggersLoading: loggerResource.loading,
      ownersLoading: teamResource.loading,
    };
  }, [list, loggerResource.data, loggerResource.loading, teamResource.data, teamResource.loading]);
}
