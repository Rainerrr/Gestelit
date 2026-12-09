/**
 * Old URL → new home (admin spec §2.4). Used by the §8 check "every old URL lands on its new route with its filter
 * applied (final 200)" and, in the sweep (S), turned into next.config.ts redirects() (permanent: false).
 * Until then each moving package owns a redirect() stub page that keeps the search params.
 * `owner` = the package that creates the stub. `query` is merged into the target's search params.
 */

export type LegacyRedirect = {
  from: string;
  to: string;
  query?: Record<string, string>;
  /** `from` also matches with ?tab=<tab> (old tab URLs). */
  tab?: string;
  owner: "P1" | "P2a" | "P2b" | "P3" | "P4" | "P5" | "P8";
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
  { from: "/admin/reports/malfunctions", to: "/admin/reports", query: { type: "malfunction" }, owner: "P2b" },
  { from: "/admin/reports/general", to: "/admin/reports", query: { type: "general" }, owner: "P2b" },
  { from: "/admin/reports/scrap", to: "/admin/reports", query: { type: "scrap" }, owner: "P2b" },
  { from: "/admin/reports/labor", to: "/admin/hr/labor", owner: "P5" },
  { from: "/admin/manage", to: "/admin/stations", owner: "P2b" },
  { from: "/admin/manage", tab: "workers", to: "/admin/workers", owner: "P2b" },
  { from: "/admin/manage", tab: "presets", to: "/admin/workflows", owner: "P2b" },
  { from: "/admin/manage/stations/posters", to: "/admin/stations/posters", owner: "P2b" },
  { from: "/admin/maintenance", to: "/admin/stations", query: { view: "maintenance" }, owner: "P2b" },
  { from: "/admin/operations", to: "/purchasing", owner: "P3" },
  { from: "/admin/operations", tab: "paper", to: "/purchasing/paper", owner: "P3" },
  { from: "/admin/operations", tab: "imports", to: "/purchasing/imports", owner: "P3" },
  { from: "/admin/operations", tab: "suppliers", to: "/purchasing/suppliers", owner: "P3" },
  { from: "/admin/sales-customers", to: "/sales/clients", query: { view: "unassigned" }, owner: "P8" },
];

/** Target URL for an old URL (keeps its own search params, then the redirect's query). Null when not legacy. */
export function legacyTarget(pathname: string, search = ""): string | null {
  const params = new URLSearchParams(search);
  const tab = params.get("tab");
  const match = LEGACY_REDIRECTS.find((entry) => entry.from === pathname && entry.tab && entry.tab === tab)
    ?? LEGACY_REDIRECTS.find((entry) => entry.from === pathname && !entry.tab);
  if (!match) return null;
  if (match.tab) params.delete("tab");
  for (const [key, value] of Object.entries(match.query ?? {})) params.set(key, value);
  const query = params.toString();
  return query ? `${match.to}?${query}` : match.to;
}
