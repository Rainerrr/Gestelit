"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { clientCacheVersion, load, peek, subscribe, type CacheEntry } from "./store";

/**
 * Stale-while-revalidate over lib/client-cache/store.ts. Shows what the cache holds for `key` at once and revalidates
 * in the background when it is older than `freshMs`, stale (a write happened, or it came from storage) or missing.
 * Concurrent mounts of one key share one request. `key` null = idle.
 *
 * - `loading`: nothing to show yet for this key (first load, skeleton).
 * - `refreshing`: data is on screen and a newer load runs ("מרענן…"), including the previous key's data while a
 *   new key loads when a caller explicitly opts in with `keepPrevious`.
 * - `error`: the last failure for this key (data, if any, is kept).
 */

export type Cached<T> = {
  data: T | undefined;
  error: unknown;
  /** A load for this key is running. */
  pending: boolean;
  loading: boolean;
  refreshing: boolean;
  /** When the shown data arrived (0 = none). */
  updatedAt: number;
  /** Start a new load now (retry, poll, after a write), even while one runs. */
  revalidate: () => Promise<void>;
};

/** Data younger than this is shown without a background request (navigating back and forth). */
export const DEFAULT_FRESH_MS = 10_000;

const EMPTY: CacheEntry = { updatedAt: 0, pending: false, stale: false };
const noop = () => () => {};

export function useCached<T>(
  key: string | null,
  loader: (signal: AbortSignal) => Promise<T>,
  options: { freshMs?: number; keepPrevious?: boolean } = {},
): Cached<T> {
  const loaderRef = useRef(loader);
  useEffect(() => {
    loaderRef.current = loader;
  });
  const subscribeKey = useCallback((listener: () => void) => (key ? subscribe(key, listener) : noop()), [key]);
  const entry = useSyncExternalStore(subscribeKey, () => (key ? peek(key) : EMPTY), () => EMPTY);
  const freshMs = options.freshMs ?? DEFAULT_FRESH_MS;
  const keepPrevious = options.keepPrevious === true;

  // Revalidate on mount / key change when the cached value is missing, stale or old, and whenever it turns stale
  // while shown (a write elsewhere on the page): nothing stays on screen from before a write.
  const version = clientCacheVersion();
  const needsRevalidation = entry.stale && !entry.pending && entry.error === undefined;
  useEffect(() => {
    if (!key) return;
    const current = peek(key);
    if (current.pending) return;
    const fresh = current.updatedAt > 0 && !current.stale && current.error === undefined && Date.now() - current.updatedAt < freshMs;
    if (fresh) return;
    load(key, (signal) => loaderRef.current(signal)).catch(() => undefined);
  }, [key, freshMs, needsRevalidation, version]);

  useEffect(() => {
    if (!key) return;
    const recover = () => {
      const current = peek(key);
      if (current.error === undefined || current.pending) return;
      const status = typeof current.error === "object" && current.error && "status" in current.error ? current.error.status : null;
      if (status !== 401 && status !== 403) void load(key, (signal) => loaderRef.current(signal)).catch(() => undefined);
    };
    window.addEventListener("online", recover);
    return () => window.removeEventListener("online", recover);
  }, [key]);

  const revalidate = useCallback(async () => {
    if (!key) return;
    await load(key, (signal) => loaderRef.current(signal), { force: true }).then(
      () => undefined,
      () => undefined,
    );
  }, [key]);

  // The last data this hook showed, for `keepPrevious` (derived during render, React's documented pattern).
  const [previous, setPrevious] = useState<{ key: string | null; data: unknown; version: number } | null>(null);
  if (entry.data !== undefined && (previous?.data !== entry.data || previous.key !== key || previous.version !== version))
    setPrevious({ key, data: entry.data, version });

  let data = entry.data as T | undefined;
  let fromPrevious = false;
  if (data === undefined && entry.error === undefined && key && keepPrevious && previous?.version === version && previous.key !== key) {
    data = previous.data as T;
    fromPrevious = true;
  }
  const hasData = data !== undefined;
  // Missing and not yet failed counts as loading even before the effect starts the request (no empty flash).
  const willLoad = !entry.pending && entry.error === undefined && (entry.stale || entry.updatedAt === 0);
  return {
    data,
    error: entry.error,
    pending: entry.pending,
    loading: key !== null && !hasData && (entry.pending || entry.error === undefined),
    refreshing: key !== null && hasData && (entry.pending || willLoad || (fromPrevious && entry.error === undefined)),
    updatedAt: fromPrevious ? 0 : entry.updatedAt,
    revalidate,
  };
}
