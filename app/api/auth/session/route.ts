import { NextResponse } from "next/server";
import { getPortalSessionUser } from "@/lib/auth/portal-session";
import { landingForRole } from "@/lib/auth/portal-policy";
export const dynamic = "force-dynamic";
export async function GET() {
  try {
    const user = await getPortalSessionUser();
    return NextResponse.json(
      {
        user,
        redirectTo: user ? landingForRole(user.portal_role) : "/sign-in",
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json(
      { error: "AUTHORIZATION_UNAVAILABLE" },
      { status: 503 },
    );
  }
}
export async function DELETE() {
  const response = NextResponse.json({ success: true });
  response.cookies.delete("sales_session");
  response.cookies.delete("admin_session");
  return response;
}
