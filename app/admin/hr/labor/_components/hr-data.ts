"use client";

import { useCallback, useEffect, useRef } from "react";
import { useCached } from "@/lib/client-cache/use-cached";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/**
 * Small data + URL helpers shared by the people screens (נוכחות ושעות, עלות עבודה, תלונות, משתמשים).
 * GET only: opening a screen never writes (R14).
 */

export type JsonState<T> = {
  data: T | null;
  /** First load, nothing to show yet: skeleton rows. */
  loading: boolean;
  /** A new request while older data is on screen: "מרענן…". */
  refreshing: boolean;
  error: string | null;
  retry: () => void;
};

const errorText = (status: number) =>
  status === 403 ? "אין לך הרשאה לנתונים האלה." : status === 400 ? "הטווח שנבחר לא תקין." : "לא הצלחנו לטעון.";

class HrLoadError extends Error {
  constructor(readonly status: number) { super(errorText(status)); }
}

async function loadHrJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { credentials: "include", cache: "no-store", signal });
  if (response.status === 401) {
    window.location.assign(`/sign-in?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
    throw new HrLoadError(401);
  }
  if (!response.ok) throw new HrLoadError(response.status);
  return (await response.json()) as T;
}

/**
 * Fetch JSON; refresh the current URL without hiding its rows. A new `revision` (after a save)
 * loads again. Cached (lib/client-cache): reopening a screen shows its last data at once and revalidates it.
 */
export function useJson<T>(url: string | null, revision = 0): JsonState<T> {
  const state = useCached<T>(url ? `hr:${url}` : null, (signal) => loadHrJson<T>(url!, signal));
  const { revalidate } = state;
  // A save bumps `revision`. The save itself already marked the shown data stale (lib/client-cache), which reloads
  // it; this only covers a caller that bumps `revision` without writing.
  const pendingRef = useRef(state.pending);
  useEffect(() => {
    pendingRef.current = state.pending;
  });
  useEffect(() => {
    if (revision === 0 || pendingRef.current) return;
    void revalidate();
  }, [revision, revalidate]);

  const retry = useCallback(() => void revalidate(), [revalidate]);
  const error = state.error !== undefined && !state.pending ? (state.error instanceof HrLoadError && state.error.message ? state.error.message : "לא הצלחנו לטעון.") : null;
  return {
    data: state.data ?? null,
    loading: state.loading,
    refreshing: state.refreshing,
    error,
    retry,
  };
}

/** POST/PUT JSON; throws the API error code (e.g. "EXTERNAL_ID_TAKEN"). */
export async function sendJson<T = Record<string, unknown>>(url: string, method: "POST" | "PUT", body: unknown): Promise<T> {
  const response = await fetch(url, {
    method,
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof payload?.error === "string" ? payload.error : "REQUEST_FAILED");
  return payload as T;
}

/** URL-backed state (R13): read params, patch them with replace (no scroll, no history spam). */
export function useUrlParams() {
  const router = useRouter();
  const pathname = usePathname() || "/";
  const searchParams = useSearchParams();
  const get = useCallback((name: string) => searchParams?.get(name) ?? null, [searchParams]);
  const set = useCallback(
    (patch: Record<string, string | null | undefined>) => {
      const next = new URLSearchParams(searchParams?.toString() ?? "");
      for (const [name, value] of Object.entries(patch)) {
        if (value === null || value === undefined || value === "") next.delete(name);
        else next.set(name, value);
      }
      const query = next.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [router, pathname, searchParams],
  );
  const hrefWith = useCallback(
    (patch: Record<string, string | null | undefined>) => {
      const next = new URLSearchParams(searchParams?.toString() ?? "");
      for (const [name, value] of Object.entries(patch)) {
        if (value === null || value === undefined || value === "") next.delete(name);
        else next.set(name, value);
      }
      const query = next.toString();
      return query ? `${pathname}?${query}` : pathname;
    },
    [pathname, searchParams],
  );
  return { get, set, hrefWith, searchParams };
}

/* ---------- Israel calendar days ("YYYY-MM-DD") ---------- */

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const isDayKey = (value: string | null | undefined): value is string => Boolean(value && DAY.test(value));

export const israelToday = (now: Date = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

const toUtc = (key: string) => {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
const fromUtc = (date: Date) => date.toISOString().slice(0, 10);

export const addDays = (key: string, days: number) => {
  const date = toUtc(key);
  date.setUTCDate(date.getUTCDate() + days);
  return fromUtc(date);
};

/** 0 = Sunday. */
export const weekdayOf = (key: string) => toUtc(key).getUTCDay();

/** The Sunday that starts the Israeli work week containing the day. */
export const weekStartOf = (key: string) => addDays(key, -weekdayOf(key));

/** Days between two keys (b − a). */
export const daysBetween = (a: string, b: string) => Math.round((toUtc(b).getTime() - toUtc(a).getTime()) / 86_400_000);

/** Sunday-first week number of the year (week 1 holds 1 January). */
export const weekNumber = (sunday: string) => {
  const jan1 = `${sunday.slice(0, 4)}-01-01`;
  return Math.floor((daysBetween(jan1, sunday) + weekdayOf(jan1)) / 7) + 1;
};

/** "29.11–5.12" (same year) or "29.12.2025–4.1.2026". */
export const rangeLabel = (from: string, to: string) => {
  const part = (key: string, withYear: boolean) => {
    const [y, m, d] = key.split("-").map(Number);
    return withYear ? `${d}.${m}.${y}` : `${d}.${m}`;
  };
  if (from === to) return part(from, true);
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  return sameYear ? `${part(from, false)}–${part(to, true)}` : `${part(from, true)}–${part(to, true)}`;
};

export const MAX_RANGE_DAYS = 93;
