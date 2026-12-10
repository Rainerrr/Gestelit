import { cached, invalidateTags } from "@/lib/server/ttl-cache";

/**
 * Short per-process cache of the authorization rows every API request reads (perf, Dec 2026).
 *
 * The session cookie is an HMAC token verified locally (lib/auth/session-token.ts, no network). What still cost a
 * Frankfurt→Mumbai round trip on every request was the `sales_users` row (active? role? session_version?) and, for
 * sales routes, the role + scope rows (two more sequential round trips). Those rows change only when an admin edits
 * a user, a password changes, or an account is activated, so they are cached here for AUTH_CACHE_TTL_MS.
 *
 * Revocation: every in-app write to those rows (users screen, password change, activation) calls
 * `invalidateAuthCache()`, so on this instance a revoke/role change applies to the very next request. A change made
 * outside the app (SQL console) or on another instance applies within AUTH_CACHE_TTL_MS. A token whose
 * session_version is NEWER than the cached row (fresh sign-in after a change elsewhere) bypasses the cache.
 * Authorization checks themselves are unchanged: the same row and the same rules, only read less often.
 */
export const AUTH_CACHE_TTL_MS = 30_000;
const AUTH_TAG = "auth";

export function cachedAuthRow<T>(kind: string, userId: string, load: () => Promise<T>): Promise<T> {
  return cached(`auth:${kind}:${userId}`, { ttlMs: AUTH_CACHE_TTL_MS, tags: [AUTH_TAG, `auth:user:${userId}`] }, load);
}

/** Drop cached authorization rows: one user, or everyone (role/scope tables, bulk changes). */
export function invalidateAuthCache(userId?: string) {
  invalidateTags([userId ? `auth:user:${userId}` : AUTH_TAG]);
}
