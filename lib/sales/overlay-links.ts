"use client";

import { useCallback, useMemo } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/**
 * Overlays are search params on any sales route (spec §2.2), rendered by the shell's OverlayHost.
 * Every package opens overlays only through this module. One overlay at a time; opening one replaces the others.
 */

export type OverlayKind = "report" | "newClient" | "ask";

export type ReportParams = {
  /** client_ref, e.g. "bina:7016" or "local:<uuid>". */
  client?: string | null;
  /** call | meeting | email */
  type?: string | null;
  /** Follow-up activity id the report resolves. */
  resolves?: string | null;
  /** Activity id to edit. */
  edit?: string | null;
  /** Voice-first: start recording once a customer is picked. */
  voice?: boolean | 1 | "1" | null;
};

export type NewClientParams = {
  name?: string | null;
  /** "report" = return to the report with the created/picked customer selected. */
  back?: "report" | null;
};

export type AskParams = {
  q?: string | null;
  /** Ask scope inherited from the page (e.g. "team" on צוות, a client_ref on a customer page). */
  scope?: string | null;
  client?: string | null;
};

export type OverlayParams = { report: ReportParams; newClient: NewClientParams; ask: AskParams };

/** Every param an overlay may own; removed together on close or when another overlay opens. */
export const OVERLAY_PARAM_KEYS = ["report", "newClient", "ask", "client", "type", "resolves", "edit", "voice", "name", "back", "q", "scope"] as const;

/** Params that belong to the page itself on some routes and must survive closing an overlay. */
const PAGE_OWNED: Record<string, readonly string[]> = {
  "/sales/activity": ["client", "type", "q", "scope"],
  "/sales/clients": ["q"],
  "/sales/jobs": ["q", "scope"],
  "/sales/ai": ["q", "scope"],
  "/sales/report": ["client", "type", "resolves", "edit", "voice"],
};

const splitPath = (currentPath: string) => {
  const [path, query = ""] = currentPath.split("#")[0].split("?");
  return { path: path || "/sales", query: new URLSearchParams(query) };
};

/** Page params that collide with overlay params are parked under this prefix while an overlay is open. */
const PARKED = "pg_";

/** Removes overlay params and restores the page's own params parked when the overlay opened. */
function stripOverlay(path: string, query: URLSearchParams) {
  const openKind = query.has("report") || query.has("newClient") || query.has("ask");
  const keep = new Set(openKind ? [] : PAGE_OWNED[path] ?? []);
  for (const key of OVERLAY_PARAM_KEYS) if (!keep.has(key)) query.delete(key);
  for (const key of [...query.keys()]) {
    if (!key.startsWith(PARKED)) continue;
    const value = query.get(key);
    query.delete(key);
    if (value !== null) query.set(key.slice(PARKED.length), value);
  }
  return query;
}

const build = (path: string, query: URLSearchParams) => {
  const text = query.toString();
  return text ? `${path}?${text}` : path;
};

function setAll(query: URLSearchParams, params: Record<string, string | number | boolean | null | undefined>) {
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === "" || value === false) continue;
    query.set(key, value === true ? "1" : String(value));
  }
}

function overlayHref(kind: OverlayKind, currentPath: string, params: Record<string, string | number | boolean | null | undefined>) {
  const { path, query } = splitPath(currentPath);
  const alreadyOpen = query.has("report") || query.has("newClient") || query.has("ask");
  // Overlay params collide with page params on some routes: park the page's values, restore them on close.
  if (!alreadyOpen)
    for (const key of PAGE_OWNED[path] ?? []) {
      const value = query.get(key);
      if (value !== null) query.set(`${PARKED}${key}`, value);
    }
  for (const key of OVERLAY_PARAM_KEYS) query.delete(key);
  query.set(kind, "1");
  setAll(query, params);
  return build(path, query);
}

/** "?report=1&client=…" on the current route. */
export function reportHref(currentPath: string, params: ReportParams = {}) {
  return overlayHref("report", currentPath, {
    client: params.client, type: params.type, resolves: params.resolves, edit: params.edit,
    voice: params.voice ? "1" : null,
  });
}

/** "?newClient=1&name=…" on the current route (default /sales). */
export function newClientHref(name?: string | null, currentPath = "/sales", back?: "report" | null) {
  return overlayHref("newClient", currentPath, { name: name?.trim() || null, back });
}

/**
 * Desktop: "?ask=1&q=…" on the current route. Phone (<1024px) routes to /sales/ai instead;
 * pass `phone: true` (or use useOverlay().open, which decides by viewport).
 */
export function askHref(q?: string | null, currentPath = "/sales", options: { phone?: boolean; scope?: string | null; client?: string | null } = {}) {
  if (options.phone) {
    const query = new URLSearchParams();
    setAll(query, { q: q?.trim() || null, scope: options.scope, client: options.client });
    return build("/sales/ai", query);
  }
  return overlayHref("ask", currentPath, { q: q?.trim() || null, scope: options.scope, client: options.client });
}

/**
 * The ask scope a page hands to ✦ (spec §4.10): a customer page → its client_ref, צוות → team, else none.
 * Old-style ?ask=1 links that carry their own params still win (callers pass those explicitly).
 */
export function askContextForPath(pathname: string): Pick<AskParams, "client" | "scope"> {
  const customer = /^\/sales\/clients\/([^/]+)$/.exec(pathname);
  if (customer) return { client: decodeURIComponent(customer[1]) };
  if (pathname === "/sales/team" || pathname.startsWith("/sales/team/")) return { scope: "team" };
  return {};
}

/** Current route without overlay params. */
export function closeOverlayHref(currentPath: string) {
  const { path, query } = splitPath(currentPath);
  return build(path, stripOverlay(path, query));
}

/** Which overlay the params describe (one at a time; report wins, then newClient, then ask). */
export function readOverlay(params: URLSearchParams | { get(key: string): string | null; has(key: string): boolean }):
  | { kind: "report"; params: ReportParams }
  | { kind: "newClient"; params: NewClientParams }
  | { kind: "ask"; params: AskParams }
  | null {
  if (params.get("report") === "1")
    return {
      kind: "report",
      params: {
        client: params.get("client"), type: params.get("type"), resolves: params.get("resolves"),
        edit: params.get("edit"), voice: params.get("voice") === "1",
      },
    };
  if (params.get("newClient") === "1")
    return { kind: "newClient", params: { name: params.get("name"), back: params.get("back") === "report" ? "report" : null } };
  if (params.get("ask") === "1")
    return { kind: "ask", params: { q: params.get("q"), scope: params.get("scope"), client: params.get("client") } };
  return null;
}

const isPhoneViewport = () => typeof window !== "undefined" && !window.matchMedia("(min-width: 1024px)").matches;

/** open/close overlays on the current route; `href` builds a link for <Link>. */
export function useOverlay() {
  const router = useRouter();
  const pathname = usePathname() || "/sales";
  const searchParams = useSearchParams();
  const currentPath = useMemo(() => {
    const query = searchParams?.toString() ?? "";
    return query ? `${pathname}?${query}` : pathname;
  }, [pathname, searchParams]);

  const href = useCallback(<K extends OverlayKind>(kind: K, params: OverlayParams[K] = {} as OverlayParams[K]) => {
    if (kind === "report") return reportHref(currentPath, params as ReportParams);
    if (kind === "newClient") {
      const value = params as NewClientParams;
      return newClientHref(value.name, currentPath, value.back);
    }
    const value = params as AskParams;
    return askHref(value.q, currentPath, { phone: isPhoneViewport(), scope: value.scope, client: value.client });
  }, [currentPath]);

  const open = useCallback(<K extends OverlayKind>(kind: K, params?: OverlayParams[K]) => {
    router.push(href(kind, params), { scroll: false });
  }, [href, router]);

  const close = useCallback(() => {
    router.replace(closeOverlayHref(currentPath), { scroll: false });
  }, [currentPath, router]);

  const current = useMemo(() => (searchParams ? readOverlay(searchParams) : null), [searchParams]);

  return { open, close, href, current, currentPath };
}

type ParamReader = { get(key: string): string | null; has(key: string): boolean };

/** True while any overlay param is present. */
export function hasOverlay(params: ParamReader) {
  return params.has("report") || params.has("newClient") || params.has("ask");
}

/**
 * The page's own value for a param, ignoring overlay params: while an overlay is open, a colliding page param
 * (e.g. the activity page's `client`) lives under "pg_<key>". Page filters read through this (url-state does).
 */
export function pageParam(params: ParamReader, key: string): string | null {
  if (!hasOverlay(params)) return params.get(key);
  if (params.has(`pg_${key}`)) return params.get(`pg_${key}`);
  return (OVERLAY_PARAM_KEYS as readonly string[]).includes(key) ? null : params.get(key);
}
