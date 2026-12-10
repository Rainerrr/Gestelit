import { salesFetch, SalesApiError } from "@/lib/sales/fetcher";

/**
 * Outlook calendar link (contract §7). Added by P0 for P6's settings page. `GET calendar` returns
 * `{ linked, created_at }`; the link itself cannot be shown again (only its hash is stored), so "העתקת קישור"
 * works only right after `createCalendarLink()`; otherwise offer a new link. A 404/405 (older server) gives
 * `{ known: false }` and the page shows the create state.
 */

export type CalendarStatus = { known: boolean; active: boolean; createdAt: string | null };

export async function getCalendarStatus(signal?: AbortSignal): Promise<CalendarStatus> {
  try {
    const json = await salesFetch<{ linked?: boolean; created_at?: string | null }>("/api/sales/calendar", { signal });
    return { known: true, active: json.linked === true, createdAt: json.created_at ?? null };
  } catch (error) {
    if (error instanceof SalesApiError && (error.status === 404 || error.status === 405)) return { known: false, active: false, createdAt: null };
    throw error;
  }
}

/** Creates a new personal feed link (the old one stops working). Returns the absolute URL to copy. */
export async function createCalendarLink(): Promise<string> {
  const json = await salesFetch<{ path: string }>("/api/sales/calendar", { method: "POST" });
  return typeof window === "undefined" ? json.path : new URL(json.path, window.location.origin).toString();
}

export async function revokeCalendarLink(): Promise<void> {
  await salesFetch("/api/sales/calendar", { method: "DELETE" });
}
