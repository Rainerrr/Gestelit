/** Deliberately excludes auth tokens, arbitrary URL parameters and DOM text. */
const filterKeys = ["search", "q", "tab", "status", "client", "customer", "customerGroup", "area", "eventType", "salesperson", "accountManager", "dateFrom", "dateTo", "from", "to", "period", "scope", "coverage", "dormancyBucket", "id", "workOrderId", "job", "doc", "station", "supplier", "group", "view", "sort", "role", "origin"];
export function currentScreenFilters(): Record<string, string> {
  if (typeof window === "undefined") return {};
  const params = new URLSearchParams(window.location.search);
  return Object.fromEntries(filterKeys.flatMap((key) => params.has(key) ? [[key, params.get(key)!.slice(0, 200)]] : []));
}

/**
 * Client context is a bounded navigation hint, never authority or factual evidence (admin spec §4.3).
 * Admits the ScreenContext contract (screen, title, tab, filters, counts, table {kind, params, rowCount},
 * selection, freshness) plus the legacy keys, size-capped: strings 500 chars, 16 keys per object, 12 items per
 * list, two levels deep, and the whole JSON at 6,000 characters (the largest parts are dropped first).
 */
const ALLOWED = ["pathname", "routeLabel", "screen", "title", "tab", "activeTab", "search", "filters", "counts", "table", "selection", "freshness", "selectedEntity", "visibleSummary"];
const MAX_JSON = 6000;

export function sanitizeScreenContext(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const clean = (item: unknown, depth: number): unknown => {
    if (typeof item === "string") return item.slice(0, 500);
    if (typeof item === "number") return Number.isFinite(item) ? item : null;
    if (typeof item === "boolean" || item === null) return item;
    if (depth > 2 || !item || typeof item !== "object") return null;
    if (Array.isArray(item)) return item.slice(0, 12).map((part) => clean(part, depth + 1));
    return Object.fromEntries(Object.entries(item).slice(0, 16).map(([key, part]) => [key.slice(0, 60), clean(part, depth + 1)]));
  };
  const result: Record<string, unknown> = Object.fromEntries(
    Object.entries(value)
      .filter(([key, item]) => ALLOWED.includes(key) && item !== undefined)
      .map(([key, item]) => [key, clean(item, 0)]),
  );
  // Size cap: drop the bulkiest optional parts until it fits.
  for (const key of ["visibleSummary", "selection", "table", "selectedEntity", "counts", "filters"]) {
    if (JSON.stringify(result).length <= MAX_JSON) break;
    delete result[key];
  }
  return result;
}

/** Read live component state at send time. Explicit controls override stale URL filters. */
export function mergeScreenContext(base: Record<string, unknown>, published: Record<string, unknown>, urlFilters: Record<string, string>) {
  const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  return sanitizeScreenContext({ ...base, ...published,
    selectedEntity: { ...record(base.selectedEntity), ...record(published.selectedEntity) },
    filters: { ...urlFilters, ...record(base.filters), ...record(published.filters) },
  });
}
