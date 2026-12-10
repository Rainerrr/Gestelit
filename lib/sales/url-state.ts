"use client";

import { useCallback, useMemo } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { hasOverlay, OVERLAY_PARAM_KEYS, pageParam } from "@/lib/sales/overlay-links";

/**
 * Typed URL filters (spec §3.2): every filter lives in the URL, updates use router.replace
 * (no history spam, no reload per keystroke). Values equal to the default are not written.
 */

export type FieldSpec =
  | { kind: "string"; default?: string }
  | { kind: "number"; default?: number }
  | { kind: "boolean"; default?: boolean }
  | { kind: "enum"; values: readonly string[]; default?: string }
  | { kind: "list"; default?: readonly string[] };

export type FilterSchema = Record<string, FieldSpec>;

type ValueOf<F extends FieldSpec> =
  F extends { kind: "string" } ? string | undefined
    : F extends { kind: "number" } ? number | undefined
      : F extends { kind: "boolean" } ? boolean
        : F extends { kind: "enum"; values: readonly (infer V)[] } ? V | undefined
          : F extends { kind: "list" } ? string[]
            : never;

export type FilterValues<S extends FilterSchema> = { [K in keyof S]: ValueOf<S[K]> };
export type FilterPatch<S extends FilterSchema> = { [K in keyof S]?: ValueOf<S[K]> | null };

type Reader = { get(key: string): string | null; has(key: string): boolean };

function parseField(spec: FieldSpec, raw: string | null): unknown {
  switch (spec.kind) {
    case "string":
      return raw ?? spec.default;
    case "number": {
      const n = raw === null || raw === "" ? NaN : Number(raw);
      return Number.isFinite(n) ? n : spec.default;
    }
    case "boolean":
      return raw === null ? Boolean(spec.default) : raw === "1" || raw === "true";
    case "enum":
      return raw !== null && spec.values.includes(raw) ? raw : spec.default;
    case "list":
      return raw ? raw.split(",").filter(Boolean) : [...(spec.default ?? [])];
  }
}

function serializeField(spec: FieldSpec, value: unknown): string | null {
  if (value === null || value === undefined) return null;
  switch (spec.kind) {
    case "string":
    case "enum":
      return value === "" || value === spec.default ? null : String(value);
    case "number":
      return value === spec.default || !Number.isFinite(Number(value)) ? null : String(value);
    case "boolean":
      return Boolean(value) === Boolean(spec.default) ? null : value ? "1" : "0";
    case "list": {
      const list = (value as string[]).filter(Boolean);
      const def = spec.default ?? [];
      const same = list.length === def.length && list.every((item, index) => item === def[index]);
      return same || list.length === 0 ? null : list.join(",");
    }
  }
}

/** Pure parse, usable outside React (tests, server). */
export function parseFilters<S extends FilterSchema>(schema: S, params: Reader): FilterValues<S> {
  const out: Record<string, unknown> = {};
  for (const [key, spec] of Object.entries(schema)) out[key] = parseField(spec, pageParam(params, key));
  return out as FilterValues<S>;
}

/** Applies a patch to a query string and returns the new query (without "?"). */
export function applyFilterPatch<S extends FilterSchema>(
  schema: S,
  current: URLSearchParams,
  patch: FilterPatch<S>,
  options: { resetKeys?: readonly string[] } = {},
) {
  const next = new URLSearchParams(current.toString());
  const overlayOpen = hasOverlay(next);
  const target = (key: string) =>
    overlayOpen && (OVERLAY_PARAM_KEYS as readonly string[]).includes(key) ? `pg_${key}` : key;
  for (const [key, value] of Object.entries(patch)) {
    const spec = schema[key];
    if (!spec) continue;
    const text = serializeField(spec, value);
    if (text === null) next.delete(target(key));
    else next.set(target(key), text);
  }
  for (const key of options.resetKeys ?? []) if (!(key in patch)) next.delete(target(key));
  return next.toString();
}

export type UrlFilters<S extends FilterSchema> = {
  values: FilterValues<S>;
  /** Merge a patch. By default changing any filter resets `page` (pass resetKeys: [] to keep it). */
  set: (patch: FilterPatch<S>, options?: { resetKeys?: readonly string[] }) => void;
  /** Clear the given keys (default: every key in the schema) back to their defaults. */
  clear: (keys?: (keyof S)[]) => void;
  /** href for a patch, for links that change filters. */
  hrefFor: (patch: FilterPatch<S>) => string;
  /** Number of keys that differ from their default (for "סינון (n)"). */
  activeCount: (keys?: (keyof S)[]) => number;
};

/**
 * Outside /sales the `?ask=1&askq=…` params belong to the portal ✦ dock, not to a sales overlay: they are set aside
 * so a page's own `q` (רכש "?q=קרטון") is still read and written as `q` while the dock is open, never as `pg_q`.
 */
const DOCK_PARAMS = ["ask", "askq"] as const;
function splitDockParams(query: string, salesRoute: boolean) {
  const page = new URLSearchParams(query);
  if (salesRoute) return { page, dock: null };
  const dock = new URLSearchParams();
  for (const key of DOCK_PARAMS) {
    const value = page.get(key);
    if (value === null) continue;
    dock.set(key, value);
    page.delete(key);
  }
  return { page, dock };
}

export function useUrlFilters<S extends FilterSchema>(schema: S): UrlFilters<S> {
  const router = useRouter();
  const pathname = usePathname() || "/sales";
  const searchParams = useSearchParams();
  const query = searchParams?.toString() ?? "";
  const salesRoute = pathname === "/sales" || pathname.startsWith("/sales/");

  const values = useMemo(() => parseFilters(schema, splitDockParams(query, salesRoute).page), [schema, query, salesRoute]);

  const hrefFor = useCallback((patch: FilterPatch<S>, options?: { resetKeys?: readonly string[] }) => {
    const resetKeys = options?.resetKeys ?? ("page" in schema ? ["page"] : []);
    const { page, dock } = splitDockParams(query, salesRoute);
    const patched = applyFilterPatch(schema, page, patch, { resetKeys });
    const merged = new URLSearchParams(patched ?? "");
    dock?.forEach((value, key) => merged.set(key, value));
    const next = merged.toString();
    return next ? `${pathname}?${next}` : pathname;
  }, [pathname, query, schema, salesRoute]);

  const set = useCallback((patch: FilterPatch<S>, options?: { resetKeys?: readonly string[] }) => {
    router.replace(hrefFor(patch, options), { scroll: false });
  }, [hrefFor, router]);

  const clear = useCallback((keys?: (keyof S)[]) => {
    const patch: Record<string, null> = {};
    for (const key of keys ?? Object.keys(schema)) patch[key as string] = null;
    router.replace(hrefFor(patch as FilterPatch<S>), { scroll: false });
  }, [hrefFor, router, schema]);

  const activeCount = useCallback((keys?: (keyof S)[]) => {
    const params = splitDockParams(query, salesRoute).page;
    return (keys ?? Object.keys(schema)).filter((key) => {
      const spec = schema[key as string];
      return spec && serializeField(spec, parseField(spec, pageParam(params, key as string))) !== null;
    }).length;
  }, [query, schema, salesRoute]);

  return { values, set, clear, hrefFor: (patch) => hrefFor(patch), activeCount };
}
