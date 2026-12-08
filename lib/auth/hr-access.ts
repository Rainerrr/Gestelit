import type { PortalRole } from "./portal-policy";

/**
 * Single gate for HR-sensitive data: attendance, hourly rates, deviation results
 * and employee complaints. Decision Q1 (default until the client answers):
 * role admin only. An "hr" role can be added here later without touching callers.
 */
export function canAccessHr(
  user: { portal_role: PortalRole } | null | undefined,
): boolean {
  return user?.portal_role === "admin";
}
