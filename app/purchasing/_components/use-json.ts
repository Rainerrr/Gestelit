"use client";

import { useCallback } from "react";
import { useCached } from "@/lib/client-cache/use-cached";
import { getJsonShared } from "@/lib/client-cache/fetch-json";

/**
 * GET-only loader for the purchasing pages (R14: viewing never POSTs). Keeps the previous data while a new URL loads
 * (spec §5 shared states: refetch keeps old rows and shows "מרענן…"). `null` URL = do not load.
 *
 * Cached (lib/client-cache): coming back to a page shows its last data at once and revalidates in the background
 * ("מרענן…" while that runs); the same URL requested twice is fetched once.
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
  const state = useCached<T>(url ? `json:${url}` : null, () => getJsonShared<T>(url!));
  const { revalidate } = state;
  const retry = useCallback(() => void revalidate(), [revalidate]);
  return {
    data: state.data ?? null,
    loading: state.loading,
    refreshing: state.refreshing,
    error: state.error !== undefined && !state.pending ? options.errorText ?? LOAD_ERROR : null,
    retry,
  };
}
