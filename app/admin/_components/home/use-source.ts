"use client";

import { useCallback, useEffect } from "react";
import { useCached } from "@/lib/client-cache/use-cached";
import { getJsonShared, HttpStatusError } from "@/lib/client-cache/fetch-json";

/**
 * One data source for a section of היום / השבוע / התראות (admin spec §5 shared states):
 * - first load: `loading` (skeleton in the real layout);
 * - refetch (poll, retry, key change with old data): the old data stays and `refreshing` is true ("מרענן…");
 * - failure: `error` for that section only; the old data, if any, is kept.
 * - 401/403: `forbidden`; the role can never load it, so polling stops (the caller hides the row).
 * GET only (R14). Polling pauses while the tab is hidden.
 *
 * Cached (lib/client-cache, perf Dec 2026): coming back to the board shows each section's last data at once and
 * revalidates it in the background; `key` names the source (namespaced "home:").
 */
export type Source<T> = {
  data: T | null;
  loading: boolean;
  refreshing: boolean;
  error: boolean;
  forbidden: boolean;
  retry: () => void;
};

/** A non-2xx answer; `status` lets a section tell "not for this role" (401/403) from a failure. */
export { HttpStatusError as HttpError };

export const isForbidden = (error: unknown) => error instanceof HttpStatusError && (error.status === 401 || error.status === 403);

const idle = async () => null;

export function useSource<T>(
  loader: ((signal: AbortSignal) => Promise<T>) | null,
  key: string,
  options: { pollMs?: number } = {},
): Source<T> {
  const enabled = Boolean(loader);
  const state = useCached<T>(enabled ? `home:${key}` : null, (loader ?? idle) as (signal: AbortSignal) => Promise<T>);
  const { revalidate } = state;
  const pollMs = options.pollMs ?? 0;
  const failed = state.error !== undefined && !state.pending;
  const forbidden = failed && isForbidden(state.error);

  useEffect(() => {
    if (!pollMs || !enabled || forbidden) return;
    const timer = setInterval(() => {
      if (typeof document === "undefined" || !document.hidden) void revalidate();
    }, pollMs);
    return () => clearInterval(timer);
  }, [pollMs, enabled, forbidden, revalidate]);

  const retry = useCallback(() => void revalidate(), [revalidate]);

  return {
    data: state.data ?? null,
    loading: state.loading,
    refreshing: state.refreshing,
    error: failed,
    forbidden,
    retry,
  };
}

/**
 * GET JSON with the session cookie; throws on a non-2xx so the section shows its inline error. Shared: the board,
 * the nav badges and the top bar asking for one URL at once make one request (and a prefetch answers the first).
 */
export async function getJson<T>(url: string, signal: AbortSignal): Promise<T> {
  return getJsonShared<T>(url, { signal });
}
