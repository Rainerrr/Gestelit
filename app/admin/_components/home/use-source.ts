"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * One data source for a section of היום / השבוע / התראות (admin spec §5 shared states):
 * - first load: `loading` (skeleton in the real layout);
 * - refetch (poll, retry, key change with old data): the old data stays and `refreshing` is true ("מרענן…");
 * - failure: `error` for that section only; the old data, if any, is kept.
 * - 401/403: `forbidden`; the role can never load it, so polling stops (the caller hides the row).
 * GET only (R14). Polling pauses while the tab is hidden.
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
export class HttpError extends Error {
  constructor(readonly status: number) {
    super(`HTTP_${status}`);
  }
}

export const isForbidden = (error: unknown) => error instanceof HttpError && (error.status === 401 || error.status === 403);

export function useSource<T>(
  loader: ((signal: AbortSignal) => Promise<T>) | null,
  key: string,
  options: { pollMs?: number } = {},
): Source<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [tick, setTick] = useState(0);
  // A load is pending while the last settled request is not the current one (no setState in the effect body).
  const [settled, setSettled] = useState<string | null>(null);
  const loaderRef = useRef(loader);
  // Declared before the load effect, so it runs first and the load always uses the latest loader.
  useEffect(() => {
    loaderRef.current = loader;
  });
  const enabled = Boolean(loader);
  const pollMs = options.pollMs ?? 0;
  const requestId = `${key}#${tick}`;

  useEffect(() => {
    const load = loaderRef.current;
    if (!load) return;
    const controller = new AbortController();
    load(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setData(result);
        setError(false);
        setForbidden(false);
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setError(true);
        setForbidden(isForbidden(reason));
      })
      .finally(() => {
        if (!controller.signal.aborted) setSettled(requestId);
      });
    return () => controller.abort();
  }, [requestId, enabled]);

  useEffect(() => {
    if (!pollMs || !enabled || forbidden) return;
    const timer = setInterval(() => {
      if (typeof document === "undefined" || !document.hidden) setTick((value) => value + 1);
    }, pollMs);
    return () => clearInterval(timer);
  }, [pollMs, enabled, forbidden]);

  const pending = enabled && settled !== requestId;

  const retry = useCallback(() => {
    setError(false);
    setTick((value) => value + 1);
  }, []);

  return {
    data,
    loading: pending && data === null,
    refreshing: pending && data !== null,
    error,
    forbidden,
    retry,
  };
}

/** GET JSON with the session cookie; throws on a non-2xx so the section shows its inline error. */
export async function getJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { credentials: "include", cache: "no-store", signal });
  if (!response.ok) throw new HttpError(response.status);
  return (await response.json()) as T;
}
