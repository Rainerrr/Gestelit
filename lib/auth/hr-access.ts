import type { PortalRole } from "./portal-policy";

/**
 * Single gate for HR-sensitive data: employee complaints, attendance, hourly
 * rates, deviation results and labour cost. Client decision Q1 is still open:
 * the default is role admin only. Adding an "hr" role later means adding it
 * here (and to the role CHECK) without touching callers.
 */
export const HR_PORTAL_ROLES: readonly PortalRole[] = ["admin"];

export const canAccessHrRole = (role: PortalRole | null | undefined) =>
  !!role && HR_PORTAL_ROLES.includes(role);

/** The single check for HR data. Safe to call on the client and the server. */
export function canAccessHr(
  user: { portal_role: PortalRole; is_active?: boolean } | null | undefined,
): boolean {
  return !!user && user.is_active !== false && canAccessHrRole(user.portal_role);
}
