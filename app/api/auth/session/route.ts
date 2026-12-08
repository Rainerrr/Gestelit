import { NextResponse } from "next/server";
import {
  getPortalSession,
  portalSessionResponse,
} from "@/lib/auth/portal-session";
import { shouldRenewSalesSession } from "@/lib/auth/session-token";
import { landingForRole } from "@/lib/auth/portal-policy";
export const dynamic = "force-dynamic";
export async function GET() {
  try {
    const session = await getPortalSession();
    const user = session?.user ?? null;
    const body = {
      user,
      redirectTo: user ? landingForRole(user.portal_role) : "/sign-in",
    };
    // Sliding session: re-issue the cookie (same session_version, so a
    // password change or revoke still ends it) when under ~4 h remain.
    if (session && shouldRenewSalesSession(session.token.exp))
      return portalSessionResponse(body, session.user);
    return NextResponse.json(body, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json(
      { error: "AUTHORIZATION_UNAVAILABLE" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
export async function DELETE() {
  const response = NextResponse.json({ success: true });
  response.cookies.delete("sales_session");
  response.cookies.delete("admin_session");
  return response;
}
