"use client";

import { useCallback, useEffect, useRef } from "react";
import { signInPathFor } from "@/lib/auth/next-path";
import { useCached } from "@/lib/client-cache/use-cached";
import { abortable, invalidate, sharedGet } from "@/lib/client-cache/store";

/**
 * Shared fetcher for the sales UI (spec §3.2). JSON in/out, AbortSignal, 401 → /sign-in?next=…,
 * typed SalesApiError with a Hebrew message. No react-query: useSalesResource is the in-house equivalent.
 */

const MESSAGES: Record<string, string> = {
  SALES_UNAUTHORIZED: "פג תוקף הכניסה. מעבירים לכניסה מחדש.",
  SALES_FORBIDDEN: "אין הרשאה לפעולה הזו.",
  RATE_LIMITED: "יותר מדי בקשות. נסו שוב בעוד רגע.",
  NETWORK: "אין חיבור. נסו שוב כשהחיבור יחזור.",
  SALES_READ_TIMEOUT: "טעינת הנתונים אורכת יותר מהרגיל. נסו שוב.",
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

export const SALES_READ_TIMEOUT_MS = 12_000;

async function readJson<T>(url: string, init?: SalesFetchInit): Promise<T> {
  const method = init?.method?.toUpperCase() ?? "GET";
  const controller = method === "GET" ? new AbortController() : null;
  const cancel = () => controller?.abort(init?.signal?.reason);
  let timedOut = false;
  const timer = controller ? setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, SALES_READ_TIMEOUT_MS) : undefined;
  if (controller && init?.signal?.aborted) cancel();
  else if (controller) init?.signal?.addEventListener("abort", cancel, { once: true });
  try {
    const response = await send(url, { ...init, signal: controller?.signal ?? init?.signal });
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  } catch (error) {
    if (timedOut && !init?.signal?.aborted) {
      throw new SalesApiError(0, "SALES_READ_TIMEOUT");
    }
    throw error;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    init?.signal?.removeEventListener("abort", cancel);
  }
}

/**
 * JSON request. Throws SalesApiError (or an AbortError when aborted).
 * A plain GET (no method, body or headers) is shared (lib/client-cache): identical GETs in flight or answered in
 * the last 2 s are made once, and a prefetched answer serves the first read of a screen.
 */
export async function salesFetch<T = unknown>(url: string, init?: SalesFetchInit): Promise<T> {
  const plainGet = !init || (Object.keys(init).every((name) => name === "signal") && init.signal !== null);
  if (plainGet) return abortable(sharedGet<T>(url, (target, signal) => readJson<T>(target, { signal })), init?.signal);
  return readJson<T>(url, init);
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
  // Cached sales screens nobody shows are dropped; the shown ones revalidate (lib/client-cache).
  invalidate((key) => key.startsWith("sales:") || key.startsWith("url:/api/sales/"));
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
 * refetches on window focus and on `sales:invalidate`.
 *
 * Cached (lib/client-cache, perf Dec 2026): the last data of a key shows at once when a screen opens again and is
 * revalidated in the background; mounts of one key share one request. Keys are namespaced "sales:".
 */
export function useSalesResource<T>(
  key: string | null,
  loader: (signal: AbortSignal) => Promise<T>,
  options: { freshMs?: number; keepPrevious?: boolean } = {},
): SalesResource<T> {
  const state = useCached<T>(key === null ? null : `sales:${key}`, loader, options);
  const focusMinMs = Math.max(FOCUS_REFETCH_MIN_MS, options.freshMs ?? 0);
  const { revalidate, pending, updatedAt } = state;
  const lastRunRef = useRef(0);
  const refetch = useCallback(() => {
    lastRunRef.current = Date.now();
    void revalidate();
  }, [revalidate]);

  const pendingRef = useRef(pending);
  const updatedAtRef = useRef(updatedAt);
  useEffect(() => {
    pendingRef.current = pending;
    updatedAtRef.current = updatedAt;
  });

  useEffect(() => {
    if (key === null) return;
    // A write already marks this entry stale (the cache revalidates it); only start one if none runs.
    const onInvalidate = () => {
      if (!pendingRef.current) refetch();
    };
    const onFocus = () => {
      if (Date.now() - Math.max(lastRunRef.current, updatedAtRef.current) > focusMinMs && !pendingRef.current) refetch();
    };
    window.addEventListener(SALES_INVALIDATE_EVENT, onInvalidate);
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onFocus);
    return () => {
      window.removeEventListener(SALES_INVALIDATE_EVENT, onInvalidate);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onFocus);
    };
  }, [key, refetch, focusMinMs]);

  const raw = state.error;
  const error = raw === undefined || isAbortError(raw) ? null : raw instanceof SalesApiError ? raw : new SalesApiError(0, "REQUEST_FAILED");
  return {
    data: state.data,
    error,
    loading: state.loading,
    refreshing: state.refreshing,
    refetch,
  };
}
