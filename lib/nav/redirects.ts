/**
 * Old URL → new home (admin spec §2.4). The single source for next.config.ts redirects() (permanent: false, sweep S)
 * and for the §8 check "every old URL lands on its new route with its filter applied (final 200)".
 * This file must stay free of imports: next.config.ts loads it directly.
 * `owner` = the package that moved the route. `query` overrides the old URL's search params, which are otherwise
 * kept (Next passes them through).
 */

export type LegacyRedirect = {
  from: string;
  to: string;
  query?: Record<string, string>;
  /** `from` also matches with ?tab=<tab> (old tab URLs). */
  tab?: string;
  owner: "P1" | "P2a" | "P2b" | "P3" | "P4" | "P5" | "P8";
  /** Old param name → new param name (e.g. the old ?highlight=<id> is the inbox's ?id=). */
  rename?: Record<string, string>;
  /** Shown in the check report. */
  note?: string;
};

export const LEGACY_REDIRECTS: LegacyRedirect[] = [
  { from: "/admin/bina/weekly", to: "/admin/weekly", owner: "P1" },
  { from: "/admin/history", to: "/admin/jobs", query: { status: "done" }, owner: "P2a" },
  { from: "/admin/bina", to: "/admin/release", owner: "P4", note: "סקירה" },
  { from: "/admin/bina", tab: "production", to: "/admin/release", query: { view: "all" }, owner: "P4" },
  { from: "/admin/bina", tab: "finance", to: "/purchasing/finance", owner: "P4" },
  { from: "/admin/bina", tab: "purchasing", to: "/purchasing", owner: "P4" },
  { from: "/admin/bina", tab: "suppliers", to: "/purchasing/suppliers", owner: "P4" },
  { from: "/admin/bina", tab: "sales", to: "/sales/team", owner: "P4" },
  { from: "/admin/bina", tab: "deliveries", to: "/admin/jobs", owner: "P4", note: "משלוחים → מגירת העבודה" },
  { from: "/admin/bina", tab: "ai", to: "/admin", query: { ask: "1" }, owner: "P4", note: "שמורים בפאנל ✦" },
  { from: "/admin/bina", tab: "sync", to: "/admin/settings/sync", owner: "P4" },
  { from: "/admin/reports/malfunctions", to: "/admin/reports", query: { type: "malfunction" }, rename: { highlight: "id" }, owner: "P2b" },
  { from: "/admin/reports/general", to: "/admin/reports", query: { type: "general" }, rename: { highlight: "id" }, owner: "P2b" },
  { from: "/admin/reports/scrap", to: "/admin/reports", query: { type: "scrap" }, rename: { highlight: "id" }, owner: "P2b" },
  { from: "/admin/reports/labor", to: "/admin/hr/labor", owner: "P5" },
  { from: "/admin/reports/labor", tab: "day", to: "/admin/hr/attendance", query: { tab: "log" }, owner: "P5", note: "יום עובד → יומן יומי" },
  { from: "/admin/reports/labor", tab: "compare", to: "/admin/hr/labor", query: { tab: "workers" }, owner: "P5" },
  { from: "/admin/manage", to: "/admin/stations", owner: "P2b" },
  { from: "/admin/manage", tab: "workers", to: "/admin/workers", owner: "P2b" },
  { from: "/admin/manage", tab: "presets", to: "/admin/workflows", owner: "P2b" },
  { from: "/admin/manage/stations/posters", to: "/admin/stations/posters", owner: "P2b" },
  { from: "/admin/maintenance", to: "/admin/stations", query: { view: "maintenance" }, owner: "P2b" },
  { from: "/admin/operations", to: "/purchasing", owner: "P3" },
  { from: "/admin/operations", tab: "paper", to: "/purchasing/paper", owner: "P3" },
  { from: "/admin/operations", tab: "imports", to: "/purchasing/imports", owner: "P3" },
  { from: "/admin/operations", tab: "suppliers", to: "/purchasing/suppliers", owner: "P3" },
  { from: "/admin/sales-customers", to: "/sales/clients", query: { view: "unassigned" }, rename: { search: "q" }, owner: "P8" },
];

/** Target URL for an old URL (keeps its own search params, then the redirect's query). Null when not legacy. */
export function legacyTarget(pathname: string, search = ""): string | null {
  const params = new URLSearchParams(search);
  const tab = params.get("tab");
  const match = LEGACY_REDIRECTS.find((entry) => entry.from === pathname && entry.tab && entry.tab === tab)
    ?? LEGACY_REDIRECTS.find((entry) => entry.from === pathname && !entry.tab);
  if (!match) return null;
  if (match.tab) params.delete("tab");
  for (const [oldKey, newKey] of Object.entries(match.rename ?? {})) {
    const value = params.get(oldKey);
    params.delete(oldKey);
    if (value && !params.has(newKey)) params.set(newKey, value);
  }
  for (const [key, value] of Object.entries(match.query ?? {})) params.set(key, value);
  const query = params.toString();
  return query ? `${match.to}?${query}` : match.to;
}

type NextRedirect = {
  source: string;
  destination: string;
  permanent: false;
  has?: { type: "query"; key: string; value?: string }[];
};

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The same list as next.config.ts redirects(): tab-specific rules first, then param renames, then the plain move.
 * Next keeps the old query string and lets the destination's own query win, so `query` overrides and the rest passes
 * through. A renamed param is captured with `has` and written under its new name (the old name rides along unused).
 */
export function nextRedirects(): NextRedirect[] {
  const withQuery = (to: string, query: Record<string, string>) => {
    const entries = Object.entries(query);
    return entries.length ? `${to}?${entries.map(([key, value]) => `${key}=${value}`).join("&")}` : to;
  };
  const tabRules: NextRedirect[] = [];
  const renameRules: NextRedirect[] = [];
  const plainRules: NextRedirect[] = [];
  for (const entry of LEGACY_REDIRECTS) {
    if (entry.tab) {
      tabRules.push({
        source: entry.from,
        has: [{ type: "query", key: "tab", value: escapeRegex(entry.tab) }],
        destination: withQuery(entry.to, entry.query ?? {}),
        permanent: false,
      });
      continue;
    }
    for (const [oldKey, newKey] of Object.entries(entry.rename ?? {})) {
      renameRules.push({
        source: entry.from,
        has: [{ type: "query", key: oldKey, value: "(?<renamed>.+)" }],
        destination: withQuery(entry.to, { ...(entry.query ?? {}), [newKey]: ":renamed" }),
        permanent: false,
      });
    }
    plainRules.push({ source: entry.from, destination: withQuery(entry.to, entry.query ?? {}), permanent: false });
  }
  return [...tabRules, ...renameRules, ...plainRules];
}
