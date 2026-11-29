import { NextResponse } from "next/server";
import { getPortalSessionUser } from "@/lib/auth/portal-session";
export { DELETE } from "@/app/api/auth/session/route";
export async function GET() {
  try {
    const user = await getPortalSessionUser();
    return NextResponse.json({ authenticated: user?.portal_role === "admin" });
  } catch {
    return NextResponse.json(
      { error: "AUTHORIZATION_UNAVAILABLE" },
      { status: 503 },
    );
  }
}
