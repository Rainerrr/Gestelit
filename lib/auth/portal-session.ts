import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { createServiceSupabase } from "@/lib/supabase/client";
import {
  createSalesSessionToken,
  SALES_SESSION_MAX_AGE,
  verifySalesSessionToken,
  type SalesSessionPayload,
} from "./session-token";
import { PORTAL_ROLES, type PortalRole } from "./portal-policy";
import { cachedAuthRow, invalidateAuthCache } from "./auth-cache";
export type PortalUser = {
  id: string;
  email: string;
  full_name: string;
  phone: string | null;
  is_active: boolean;
  portal_role: PortalRole;
  session_version: number;
};
export async function getPortalSessionUser(): Promise<PortalUser | null> {
  return (await getPortalSession())?.user ?? null;
}
/** The signed-in user together with the verified token (for its expiry). */
export async function getPortalSession(): Promise<{
  user: PortalUser;
  token: SalesSessionPayload;
} | null> {
  const jar = await cookies();
  const token = verifySalesSessionToken(jar.get("sales_session")?.value);
  if (!token) return null;
  const load = () => loadPortalUserRow(token.sub);
  let data = await cachedAuthRow("portal-user", token.sub, load);
  // A token newer than the cached row (signed in again after a change made elsewhere): read the row now.
  if (data && data.session_version < token.ver) {
    invalidateAuthCache(token.sub);
    data = await cachedAuthRow("portal-user", token.sub, load);
  }
  if (
    !data?.is_active ||
    data.session_version !== token.ver ||
    !PORTAL_ROLES.includes(data.portal_role)
  )
    return null;
  return { user: { ...data }, token };
}
async function loadPortalUserRow(id: string): Promise<PortalUser | null> {
  const { data, error } = await createServiceSupabase()
    .from("sales_users")
    .select("id,email,full_name,phone,is_active,portal_role,session_version")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error("AUTHORIZATION_UNAVAILABLE");
  return (data as PortalUser | null) ?? null;
}
export function portalSessionResponse<T>(body: T, user: PortalUser) {
  const response = NextResponse.json(body, {
    headers: { "Cache-Control": "no-store" },
  });
  response.cookies.set("sales_session", createSalesSessionToken(user), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: SALES_SESSION_MAX_AGE,
    path: "/",
  });
  response.cookies.delete("admin_session");
  return response;
}
export function publicRequestOrigin(request: Request) {
  if (process.env.NODE_ENV === "production")
    return new URL(
      process.env.PUBLIC_APP_URL ??
        process.env.RENDER_EXTERNAL_URL ??
        "https://gestelit.onrender.com",
    ).origin;
  return `http://${request.headers.get("host") ?? new URL(request.url).host}`;
}
export function assertSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== publicRequestOrigin(request))
    throw new Error("ORIGIN_FORBIDDEN");
  if (request.headers.get("sec-fetch-site") === "cross-site")
    throw new Error("ORIGIN_FORBIDDEN");
}
