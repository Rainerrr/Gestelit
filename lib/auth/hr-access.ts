import type { PortalRole } from "./portal-policy";

// HR data (employee complaints now; attendance and rates later) is visible to
// these portal roles only. Client decision Q1 is still open: today it is admin
// only. Adding an "hr" role later means adding it here (and to the role CHECK).
export const HR_PORTAL_ROLES: readonly PortalRole[] = ["admin"];

export const canAccessHrRole = (role: PortalRole | null | undefined) =>
  !!role && HR_PORTAL_ROLES.includes(role);

/** The single check for HR data. Safe to call on the client and the server. */
export const canAccessHr = (
  user: { portal_role: PortalRole; is_active?: boolean } | null | undefined,
) => !!user && user.is_active !== false && canAccessHrRole(user.portal_role);
