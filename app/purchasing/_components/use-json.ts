"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * GET-only loader for the purchasing pages (R14: viewing never POSTs). Keeps the previous data while a new URL loads
 * (spec §5 shared states: refetch keeps old rows and shows "מרענן…"); a newer URL aborts the older request.
 * `null` URL = do not load.
 */
export type JsonState<T> = {
  data: T | null;
  /** First load: no data yet (skeleton rows). */
  loading: boolean;
  /** A newer request is running while older data is on screen. */
  refreshing: boolean;
  error: string | null;
  retry: () => void;
};

export const LOAD_ERROR = "לא הצלחנו לטעון.";

export function useJson<T>(url: string | null, options: { errorText?: string } = {}): JsonState<T> {
  const [data, setData] = useState<T | null>(null);
  const [busy, setBusy] = useState(Boolean(url));
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const errorText = useRef(options.errorText ?? LOAD_ERROR);

  useEffect(() => {
    if (!url) {
      setBusy(false);
      return;
    }
    const controller = new AbortController();
    setBusy(true);
    setError(null);
    (async () => {
      try {
        const response = await fetch(url, { signal: controller.signal, credentials: "include", cache: "no-store" });
        if (!response.ok) throw Error(String(response.status));
        const body = (await response.json()) as T;
        if (!controller.signal.aborted) setData(body);
      } catch {
        if (!controller.signal.aborted) setError(errorText.current);
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    })();
    return () => controller.abort();
  }, [url, revision]);

  const retry = useCallback(() => setRevision((value) => value + 1), []);
  return { data, loading: busy && data === null, refreshing: busy && data !== null, error, retry };
}
