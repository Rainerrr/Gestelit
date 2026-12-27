"use client";

import { load, peek, PREFETCH_HIT_MS } from "@/lib/client-cache/store";
import { DEFAULT_FRESH_MS } from "@/lib/client-cache/use-cached";
import { prefetchJson } from "@/lib/client-cache/fetch-json";
import type { PortalRole } from "@/lib/auth/portal-policy";

/**
 * Warm the data of a portal page before it mounts (perf, Dec 2026):
 * - the page being opened, in parallel with the session check (PortalProvider), instead of after it;
 * - a nav link the pointer rests on or the keyboard focuses (installNavPrefetch);
 * - the role's main pages once the first page settled and the browser is idle.
 *
 * Every loader here is the one the page itself uses with the page's own cache key (lib/client-cache), so the page
 * finds the answer (or the request in flight) and shows it at once; a page whose loaders are private gets its GETs
 * warmed instead (served for PREFETCH_HIT_MS). Only GETs; the server authorizes each one as usual, so a prefetch for
 * a page the role cannot open just fails quietly. Page modules load lazily (import()), never into the shell bundle.
 */

export type PrefetchContext = { role: PortalRole; hr: boolean; salesManager: boolean };

type Warm = (ctx: PrefetchContext) => Promise<void>;

/** Load a resource unless the cache already holds it fresh or a load runs. */
function warm<T>(key: string, loader: (signal: AbortSignal) => Promise<T>) {
  const entry = peek(key);
  if (entry.pending || (entry.updatedAt && !entry.stale && Date.now() - entry.updatedAt < DEFAULT_FRESH_MS)) return;
  load(key, loader, { prefetch: true }).catch(() => undefined);
}

const ROUTES: Array<{ path: string; roles: readonly PortalRole[]; run: Warm }> = [
  {
    // תמונת מצב, the admin landing page: one source (the summary route, one database call).
    path: "/admin",
    roles: ["admin"],
    run: async () => {
      const { dashboardSourceKey, defaultDashboardQuery, loadDashboard } = await import("@/app/admin/_components/dashboard/dashboard-resource");
      const query = defaultDashboardQuery();
      warm(`home:${dashboardSourceKey(query)}`, loadDashboard(query));
    },
  },
  {
    // היום, the operational board (moved from /admin to /admin/today).
    path: "/admin/today",
    roles: ["admin"],
    run: async ({ hr }) => {
      const data = await import("@/app/admin/_components/home/today-data");
      const { portalPeriodRange } = await import("@/components/kit/page/period-chips");
      const week = portalPeriodRange("7d");
      // Keys and loaders exactly as TodayBoard's useSource calls (namespaced "home:").
      warm("home:production", data.loadProduction);
      warm("home:incoming", data.loadIncoming);
      warm("home:reports", data.loadReportCounts);
      warm("home:sales", (signal) => data.loadSales(signal));
      warm(`home:purchasing:${week.from}`, (signal) => data.loadPurchasing(signal, week));
      if (hr) warm(`home:people:${hr}`, (signal) => data.loadPeople(signal));
      warm("home:floor", (signal) => data.loadFloor(signal));
    },
  },
  {
    path: "/admin/weekly",
    roles: ["admin"],
    run: async () => {
      const { weekStartOf } = await import("@/app/admin/_components/home/weekly-data");
      const { addIsraelDays } = await import("@/app/admin/_components/home/today-data");
      const { israelDate } = await import("@/lib/manufacturing/overview");
      const start = weekStartOf(israelDate());
      const end = addIsraelDays(start, 7);
      prefetchJson(`/api/admin/bina/weekly?start=${start}`);
      prefetchJson(`/api/admin/bina/weekly?start=${addIsraelDays(start, -7)}`);
      prefetchJson("/api/admin/jobs?status=all");
      prefetchJson(`/api/admin/dashboard/recent-sessions?since=${start}T00:00:00%2B02:00&until=${end}T00:00:00%2B02:00&limit=2000`);
    },
  },
  {
    path: "/purchasing",
    roles: ["admin", "purchasing"],
    run: async () => {
      const { purchasingPeriodRange } = await import("@/app/purchasing/_components/toolbar");
      const { getJsonShared } = await import("@/lib/client-cache/fetch-json");
      const range = purchasingPeriodRange("ytd");
      // ProcurementLedger's default URL (period ytd, no search, lines on landing) and the supplier roles.
      const url = `/api/admin/operations?${new URLSearchParams({ view: "procurement", from: range.from, to: range.to, search: "", lines: "1" })}`;
      warm(`json:${url}`, () => getJsonShared(url));
      warm("json:/api/admin/supplier-roles", () => getJsonShared("/api/admin/supplier-roles"));
    },
  },
  {
    path: "/purchasing/paper",
    roles: ["admin", "purchasing"],
    run: async () => {
      const { purchasingPeriodRange } = await import("@/app/purchasing/_components/toolbar");
      const { getJsonShared } = await import("@/lib/client-cache/fetch-json");
      // PaperBoard's default view (period 5y, every family): the paper analysis, the supplier roles, the lamination lines.
      const range = purchasingPeriodRange("5y");
      const urls = [
        `/api/admin/paper?${new URLSearchParams({ from: range.from, to: range.to, type: "" })}`,
        "/api/admin/supplier-roles",
        `/api/admin/operations?${new URLSearchParams({ view: "procurement", from: range.from, to: range.to, search: "למינציה" })}`,
      ];
      for (const url of urls) warm(`json:${url}`, () => getJsonShared(url));
    },
  },
  {
    path: "/purchasing/finance",
    roles: ["admin", "purchasing"],
    run: async () => {
      const { fetchOpenCustomerInvoices } = await import("@/app/purchasing/finance/_components/use-open-invoices");
      warm("finance:open-customer-invoices", async () => ({ ...(await fetchOpenCustomerInvoices()), loadedAt: Date.now() }));
    },
  },
  {
    path: "/sales",
    roles: ["admin", "sales"],
    run: async ({ role, salesManager }) => {
      (await import("@/lib/sales/use-sales-session")).preloadSalesSession();
      const { todayResources } = await import("@/components/sales/today/use-today-data");
      for (const [key, loader] of todayResources(role === "admin" || salesManager)) warm(`sales:${key}`, loader);
    },
  },
  {
    path: "/sales/activity",
    roles: ["admin", "sales"],
    run: async ({ role, salesManager }) => {
      (await import("@/lib/sales/use-sales-session")).preloadSalesSession();
      const { defaultActivityResource } = await import("@/components/sales/activity/use-activity-feed");
      const [key, loader] = defaultActivityResource(role === "admin" || salesManager);
      warm(`sales:${key}`, loader);
    },
  },
];

/**
 * Warm `href` (a nav link: path, maybe with a query) for this role. Only a bare path is warmed: a link that carries
 * filters opens a different query than the page's default one.
 */
export function prefetchRoute(href: string, ctx: PrefetchContext | null) {
  if (!ctx) return;
  let url: URL;
  try {
    url = new URL(href, window.location.origin);
  } catch {
    return;
  }
  if (url.origin !== window.location.origin || url.search) return;
  const path = url.pathname.replace(/\/$/, "") || "/";
  const route = ROUTES.find((item) => item.path === path);
  if (!route || !route.roles.includes(ctx.role)) return;
  route.run(ctx).catch(() => undefined);
}

/** Bare paths the prefetch knows for a role, in nav order (for the idle warm-up). */
export const prefetchablePaths = (role: PortalRole) => ROUTES.filter((route) => route.roles.includes(role)).map((route) => route.path);

/* ---------- Hover / focus / idle ---------- */

let currentContext: PrefetchContext | null = null;
let installed = false;
const hovered = new Map<string, number>();

/** Called by PortalProvider whenever the signed-in user changes. */
export function setPrefetchContext(ctx: PrefetchContext | null) {
  currentContext = ctx;
}

/**
 * The role last seen in this browser (role flags only, nothing personal), in localStorage like the existing
 * "isAdmin" hint: on a reload or a new tab it lets the page's data start loading beside the session check. The server authorizes every request; a wrong guess only
 * wastes a GET.
 */
const CONTEXT_KEY = "gestelit:prefetch-context";
export function readPrefetchContext(): PrefetchContext | null {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(CONTEXT_KEY) ?? "null") as PrefetchContext | null;
    return parsed && typeof parsed.role === "string" ? parsed : null;
  } catch {
    return null;
  }
}
export function rememberPrefetchContext(ctx: PrefetchContext | null) {
  try {
    if (ctx) window.localStorage.setItem(CONTEXT_KEY, JSON.stringify(ctx));
    else window.localStorage.removeItem(CONTEXT_KEY);
  } catch {
    // Storage blocked: no early start on reload.
  }
}

/** The sales session tells manager vs rep (which היום resources to warm). */
export function noteSalesManager(isManager: boolean) {
  if (!currentContext || currentContext.salesManager === isManager) return;
  currentContext = { ...currentContext, salesManager: isManager };
  rememberPrefetchContext(currentContext);
}

function onIntent(event: Event) {
  const target = event.target instanceof Element ? event.target.closest("a[href]") : null;
  const href = target?.getAttribute("href");
  if (!href || !href.startsWith("/")) return;
  const now = Date.now();
  // One warm-up per link per PREFETCH window, however often the pointer crosses it.
  if (now - (hovered.get(href) ?? 0) < PREFETCH_HIT_MS / 3) return;
  hovered.set(href, now);
  prefetchRoute(href, currentContext);
}

/** Document-level listeners: every nav link (side nav, tabs, more sheet, in-page links) gets hover/focus warm-up. */
export function installNavPrefetch() {
  if (installed || typeof document === "undefined") return;
  installed = true;
  document.addEventListener("pointerover", onIntent, { passive: true });
  document.addEventListener("focusin", onIntent, { passive: true });
  document.addEventListener("touchstart", onIntent, { passive: true });
}

let idleScheduled = false;

/**
 * Once per tab, a few seconds after the first page settled and when the browser is idle: warm the role's other main
 * pages one at a time (so the 0.5-CPU server is never flooded), skipping the page on screen.
 */
export function scheduleIdlePrefetch(ctx: PrefetchContext, currentPath: string) {
  // Sales has several concurrent reads of its own. An idle browser does not mean
  // that the database is idle. Keep hover, touch, focus and current-page preloads.
  if (idleScheduled || typeof window === "undefined" || /^\/sales(?:\/|$)/.test(currentPath)) return;
  idleScheduled = true;
  // At most three pages: the role's main screens, not every screen it may open.
  const paths = prefetchablePaths(ctx.role).filter((path) => path !== currentPath).slice(0, 3);
  const idle = (callback: () => void) => {
    if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(callback, { timeout: 5_000 });
    else window.setTimeout(callback, 1_000);
  };
  const next = (index: number) => {
    if (index >= paths.length || currentContext?.role !== ctx.role) return;
    idle(() => {
      // A sign-in or admin page may have scheduled this before we navigated.
      if (window.location.pathname !== currentPath || currentContext?.role !== ctx.role || document.hidden) return;
      prefetchRoute(paths[index], currentContext);
      window.setTimeout(() => next(index + 1), 1_500);
    });
  };
  window.setTimeout(() => next(0), 4_000);
}
