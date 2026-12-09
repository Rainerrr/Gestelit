"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { signInPathFor } from "@/lib/auth/next-path";

/**
 * Shared fetcher for the sales UI (spec §3.2). JSON in/out, AbortSignal, 401 → /sign-in?next=…,
 * typed SalesApiError with a Hebrew message. No react-query: useSalesResource is the in-house equivalent.
 */

const MESSAGES: Record<string, string> = {
  SALES_UNAUTHORIZED: "פג תוקף הכניסה. מעבירים לכניסה מחדש.",
  SALES_FORBIDDEN: "אין הרשאה לפעולה הזו.",
  RATE_LIMITED: "יותר מדי בקשות. נסו שוב בעוד רגע.",
  NETWORK: "אין חיבור. נסו שוב כשהחיבור יחזור.",
  SALES_CLIENT_NOT_FOUND: "הלקוח לא נמצא.",
  SALES_ACTIVITY_NOT_FOUND: "הדיווח לא נמצא, או שאין הרשאה לערוך אותו.",
  SALES_QUOTE_NOT_FOUND: "ההצעה לא נמצאה.",
};

export class SalesApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly payload: Record<string, unknown>;
  constructor(status: number, code: string, payload: Record<string, unknown> = {}, message?: string) {
    super(message ?? MESSAGES[code] ?? (status === 403 ? MESSAGES.SALES_FORBIDDEN : "לא הצלחנו לטעון. נסו שוב."));
    this.name = "SalesApiError";
    this.status = status;
    this.code = code;
    this.payload = payload;
  }
}

export const isAbortError = (error: unknown) =>
  error instanceof DOMException ? error.name === "AbortError" : error instanceof Error && error.name === "AbortError";

let redirecting = false;
function redirectToSignIn() {
  if (typeof window === "undefined" || redirecting) return;
  redirecting = true;
  window.location.assign(signInPathFor(window.location.pathname, window.location.search));
}

export type SalesFetchInit = Omit<RequestInit, "body"> & { body?: BodyInit | null; json?: unknown };

async function send(url: string, init: SalesFetchInit = {}) {
  const { json, headers, ...rest } = init;
  const finalHeaders = new Headers(headers);
  let body = rest.body;
  if (json !== undefined) {
    finalHeaders.set("Content-Type", "application/json");
    body = JSON.stringify(json);
  }
  let response: Response;
  try {
    response = await fetch(url, { credentials: "include", cache: "no-store", ...rest, headers: finalHeaders, body });
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new SalesApiError(0, "NETWORK");
  }
  if (response.ok) return response;
  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  const code = typeof payload.error === "string" ? payload.error
    : response.status === 401 ? "SALES_UNAUTHORIZED" : response.status === 403 ? "SALES_FORBIDDEN" : "REQUEST_FAILED";
  if (response.status === 401) redirectToSignIn();
  throw new SalesApiError(response.status, code, payload);
}

/** JSON request. Throws SalesApiError (or an AbortError when aborted). */
export async function salesFetch<T = unknown>(url: string, init?: SalesFetchInit): Promise<T> {
  const response = await send(url, init);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

/** Binary download (Excel exports). */
export async function salesFetchBlob(url: string, init?: SalesFetchInit): Promise<{ blob: Blob; filename: string | null }> {
  const response = await send(url, init);
  const disposition = response.headers.get("Content-Disposition") ?? "";
  const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
  return { blob: await response.blob(), filename: match ? decodeURIComponent(match[1]) : null };
}

/** Builds "path?a=1&b=2", skipping empty values. */
export function withQuery(path: string, params: Record<string, string | number | boolean | null | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params))
    if (value !== null && value !== undefined && value !== "" && value !== false) query.set(key, String(value));
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}

/* ---------- Invalidation ---------- */

export const SALES_INVALIDATE_EVENT = "sales:invalidate";
/** Legacy event the bell already listens to. */
const BELL_REFRESH_EVENT = "sales-notifications:refresh";

/** Every mounted useSalesResource refetches (Today, activity, customer page…), and the bell refreshes. */
export function invalidateSales() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(SALES_INVALIDATE_EVENT));
  window.dispatchEvent(new Event(BELL_REFRESH_EVENT));
}

/* ---------- useSalesResource ---------- */

export type SalesResource<T> = {
  data: T | undefined;
  error: SalesApiError | null;
  /** First load for this key with no data to show yet. */
  loading: boolean;
  /** A refetch while older data stays on screen ("מרענן…"). */
  refreshing: boolean;
  refetch: () => void;
};

const FOCUS_REFETCH_MIN_MS = 15_000;

/**
 * Loads `loader` for `key` (null = idle). Keeps the previous data while refetching or when the key changes,
 * refetches on window focus and on `sales:invalidate`, aborts stale requests.
 */
export function useSalesResource<T>(key: string | null, loader: (signal: AbortSignal) => Promise<T>): SalesResource<T> {
  const [state, setState] = useState<{ data: T | undefined; error: SalesApiError | null; pending: boolean; dataKey: string | null }>({
    data: undefined, error: null, pending: key !== null, dataKey: null,
  });
  const loaderRef = useRef(loader);
  const controllerRef = useRef<AbortController | null>(null);
  const lastRunRef = useRef(0);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    loaderRef.current = loader;
  });

  useEffect(() => {
    if (key === null) return;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    lastRunRef.current = Date.now();
    // Mark pending asynchronously (after the abort) so a fast re-render does not flash.
    queueMicrotask(() => {
      if (!controller.signal.aborted) setState((prev) => (prev.pending ? prev : { ...prev, pending: true }));
    });
    loaderRef.current(controller.signal).then(
      (data) => {
        if (controller.signal.aborted) return;
        setState({ data, error: null, pending: false, dataKey: key });
      },
      (error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return;
        const typed = error instanceof SalesApiError ? error : new SalesApiError(0, "REQUEST_FAILED");
        setState((prev) => ({ ...prev, error: typed, pending: false }));
      },
    );
    return () => controller.abort();
  }, [key, tick]);

  const refetch = useCallback(() => setTick((value) => value + 1), []);

  useEffect(() => {
    if (key === null) return;
    const onInvalidate = () => refetch();
    const onFocus = () => {
      if (Date.now() - lastRunRef.current > FOCUS_REFETCH_MIN_MS) refetch();
    };
    window.addEventListener(SALES_INVALIDATE_EVENT, onInvalidate);
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener(SALES_INVALIDATE_EVENT, onInvalidate);
      window.removeEventListener("focus", onFocus);
    };
  }, [key, refetch]);

  const hasData = state.data !== undefined;
  return {
    data: state.data,
    error: state.error,
    loading: key !== null && !hasData && (state.pending || state.error === null),
    refreshing: key !== null && hasData && state.pending,
    refetch,
  };
}
