import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { createSalesSessionToken } from "./session-token";
export { hashSalesPassword, verifySalesPassword } from "./session-token";
import { getPortalSessionUser } from "./portal-session";
import { createServiceSupabase } from "@/lib/supabase/client";
import { cachedAuthRow } from "./auth-cache";

export const SALES_SESSION_COOKIE = "sales_session";
const SALES_SESSION_MAX_AGE = 60 * 60 * 12;

export type SalesUser = {
  id: string;
  email: string;
  full_name: string;
  phone: string | null;
  is_active: boolean;
  is_admin: boolean;
  roles: SalesRole[];
  scopes: SalesScope[];
  session_version?: number;
};

export type SalesRole = "sales_rep" | "sales_manager" | "sales_admin";
export type SalesScope =
  | "sales_activity_write"
  | "sales_personal_view"
  | "sales_team_view"
  | "sales_export"
  | "sales_ai_query"
  | "sales_client_manage";

const SALES_ROLES = new Set<SalesRole>([
  "sales_rep",
  "sales_manager",
  "sales_admin",
]);
const SALES_SCOPES = new Set<SalesScope>([
  "sales_activity_write",
  "sales_personal_view",
  "sales_team_view",
  "sales_export",
  "sales_ai_query",
  "sales_client_manage",
]);

export function parseSalesAuthorizationRows(
  roleRows: Array<{ role_key: unknown }>,
  scopeRows: Array<{ scope_key: unknown }>,
) {
  const roles = Array.from(new Set(roleRows.map((row) => row.role_key))).filter(
    (role): role is SalesRole => SALES_ROLES.has(role as SalesRole),
  );
  if (roles.length === 0) throw new Error("SALES_FORBIDDEN");
  const scopes = Array.from(
    new Set(scopeRows.map((row) => row.scope_key)),
  ).filter((scope): scope is SalesScope =>
    SALES_SCOPES.has(scope as SalesScope),
  );
  if (scopes.length === 0) throw new Error("SALES_FORBIDDEN");
  return { roles, scopes };
}

export async function loadSalesAuthorization(
  salesUserId: string,
  supabase = createServiceSupabase(),
): Promise<{ roles: SalesRole[]; scopes: SalesScope[] }> {
  const now = new Date().toISOString();
  const rolesResult = await supabase
    .from("sales_user_roles")
    .select("role_key")
    .eq("sales_user_id", salesUserId)
    .lte("valid_from", now)
    .or(`valid_to.is.null,valid_to.gt.${now}`);

  if (rolesResult.error) throw new Error("SALES_AUTHORIZATION_UNAVAILABLE");
  const roleRows = rolesResult.data ?? [];
  const roles = Array.from(new Set(roleRows.map((row) => row.role_key))).filter(
    (role): role is SalesRole => SALES_ROLES.has(role as SalesRole),
  );
  if (roles.length === 0) throw new Error("SALES_FORBIDDEN");

  const scopesResult = await supabase
    .from("sales_role_scopes")
    .select("scope_key")
    .in("role_key", roles);
  if (scopesResult.error) throw new Error("SALES_AUTHORIZATION_UNAVAILABLE");

  return parseSalesAuthorizationRows(roleRows, scopesResult.data ?? []);
}

/**
 * The portal admin (the owner) always gets the team views (admin spec §2.2/§5.22): the users screen grants
 * sales_admin to every admin, but a missing or stale grant must not drop the owner onto a rep's own "היום".
 * Any grants on record are kept; sales_admin and every sales scope are added on top.
 */
export async function loadPortalAdminSalesAuthorization(
  salesUserId: string,
  supabase = createServiceSupabase(),
): Promise<{ roles: SalesRole[]; scopes: SalesScope[] }> {
  let granted: { roles: SalesRole[]; scopes: SalesScope[] } = { roles: [], scopes: [] };
  try {
    granted = await loadSalesAuthorization(salesUserId, supabase);
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "SALES_FORBIDDEN") throw error;
  }
  return portalAdminSalesAuthorization(granted);
}

export function portalAdminSalesAuthorization(granted: { roles: SalesRole[]; scopes: SalesScope[] }) {
  const roles = granted.roles.filter((role) => role !== "sales_rep");
  return {
    roles: Array.from(new Set<SalesRole>([...roles, "sales_admin"])),
    scopes: Array.from(new Set<SalesScope>([...granted.scopes, ...SALES_SCOPES])),
  };
}

export function createSalesResponseWithSession<T>(
  data: T,
  user: SalesUser,
  status = 200,
) {
  const response = NextResponse.json(data, { status });
  response.cookies.set(SALES_SESSION_COOKIE, createSalesSessionToken(user), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: SALES_SESSION_MAX_AGE,
    path: "/",
  });
  return response;
}

export async function clearSalesSessionCookie() {
  const cookieStore = await cookies();
  cookieStore.delete(SALES_SESSION_COOKIE);
}

export async function getSalesSessionUser(): Promise<SalesUser | null> {
  const data = await getPortalSessionUser();
  if (!data) return null;
  if (data.portal_role === "purchasing") throw new Error("SALES_FORBIDDEN");
  // Two sequential round trips (roles, then their scopes) cached per user and portal role (lib/auth/auth-cache.ts).
  // SALES_FORBIDDEN is an error, so it is never cached: a newly granted role works on the next request.
  const { roles, scopes } = await cachedAuthRow(`sales-authz:${data.portal_role}`, data.id, () => {
    const supabase = createServiceSupabase();
    return data.portal_role === "admin"
      ? loadPortalAdminSalesAuthorization(data.id, supabase)
      : loadSalesAuthorization(data.id, supabase);
  });
  return {
    ...data,
    roles: [...roles],
    scopes: [...scopes],
    is_admin: scopes.includes("sales_team_view"),
  } as SalesUser;
}

export async function requireSalesSessionUser() {
  const user = await getSalesSessionUser();
  if (!user) {
    throw new Error("SALES_UNAUTHORIZED");
  }
  return user;
}

export async function requireSalesScope(scope: SalesScope) {
  const user = await requireSalesSessionUser();
  if (!user.scopes.includes(scope)) {
    throw new Error("SALES_FORBIDDEN");
  }
  return user;
}
