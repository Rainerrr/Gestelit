import { salesFetch, SalesApiError } from "@/lib/sales/fetcher";

/**
 * Outlook calendar link (contract §7). Added by P0 for P6's settings page. The backend is adding a GET status;
 * until it exists (404/405) `getCalendarStatus` returns { known: false } and the page shows the create state.
 */

export type CalendarStatus = { known: boolean; active: boolean; createdAt: string | null };

export async function getCalendarStatus(signal?: AbortSignal): Promise<CalendarStatus> {
  try {
    const json = await salesFetch<{ active?: boolean; connected?: boolean; created_at?: string | null; createdAt?: string | null }>("/api/sales/calendar", { signal });
    const active = Boolean(json.active ?? json.connected);
    return { known: true, active, createdAt: json.created_at ?? json.createdAt ?? null };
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
