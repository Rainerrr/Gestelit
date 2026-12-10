import { abortable, load, peek, PREFETCH_HIT_MS, sharedGet } from "./store";

/** A non-2xx answer. `status` lets callers tell "not for this role" (401/403) from a failure. */
export class HttpStatusError extends Error {
  constructor(readonly status: number) {
    super(`HTTP_${status}`);
  }
}

/** GET JSON with the session cookie; throws HttpStatusError on a non-2xx. Never cached by the browser itself. */
export async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { credentials: "include", cache: "no-store", signal });
  if (!response.ok) throw new HttpStatusError(response.status);
  return (await response.json()) as T;
}

/**
 * Shared GET: identical requests in flight (or answered in the last `maxAgeMs`) are made once. `signal` aborts this
 * caller only.
 */
export function getJsonShared<T>(url: string, options: { maxAgeMs?: number; signal?: AbortSignal | null } = {}): Promise<T> {
  return abortable(sharedGet<T>(url, (target, signal) => fetchJson<T>(target, signal), options.maxAgeMs), options.signal);
}

/**
 * Warm a GET for a page that is likely next (hover, idle, the page being opened). Its answer serves the page's first
 * read for PREFETCH_HIT_MS. Skips what is already loading or fresh. Failures are ignored (the page will ask again).
 */
export function prefetchJson(url: string) {
  const entry = peek(`url:${url}`);
  if (entry.pending || (entry.updatedAt && !entry.stale && Date.now() - entry.updatedAt < PREFETCH_HIT_MS)) return;
  load(`url:${url}`, (signal) => fetchJson(url, signal), { prefetch: true }).catch(() => undefined);
}
