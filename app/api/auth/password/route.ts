import { NextResponse } from "next/server";
import { invalidateAuthCache } from "@/lib/auth/auth-cache";
import {
  getPortalSessionUser,
  assertSameOrigin,
} from "@/lib/auth/portal-session";
import {
  hashSalesPassword,
  verifySalesPassword,
} from "@/lib/auth/session-token";
import { createServiceSupabase } from "@/lib/supabase/client";
import { checkSalesLoginRateLimit } from "@/lib/auth/sales-login-rate-limit";
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await getPortalSessionUser();
    if (!user)
      return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    const body = await request.json();
    if (
      typeof body.newPassword !== "string" ||
      body.newPassword.length < 12 ||
      body.newPassword.length > 256 ||
      typeof body.currentPassword !== "string" ||
      body.currentPassword.length > 256
    )
      return NextResponse.json(
        { error: "PASSWORD_TOO_SHORT" },
        { status: 400 },
      );
    const rate = await checkSalesLoginRateLimit(request, user.email, "failure");
    if (!rate.allowed)
      return NextResponse.json({ error: "RATE_LIMITED" }, { status: 429 });
    const db = createServiceSupabase();
    const { data, error } = await db
      .from("sales_users")
      .select("password_hash")
      .eq("id", user.id)
      .single();
    if (error) throw error;
    if (!verifySalesPassword(body.currentPassword, data.password_hash))
      return NextResponse.json(
        { error: "INVALID_CURRENT_PASSWORD" },
        { status: 400 },
      );
    const changed = await db
      .from("sales_users")
      .update({ password_hash: hashSalesPassword(body.newPassword) })
      .eq("id", user.id)
      .eq("session_version", user.session_version)
      .select("id")
      .single();
    invalidateAuthCache(user.id);
    if (changed.error) throw changed.error;
    await checkSalesLoginRateLimit(request, user.email, "success");
    const response = NextResponse.json({ success: true });
    response.cookies.delete("sales_session");
    response.cookies.delete("admin_session");
    return response;
  } catch {
    return NextResponse.json(
      { error: "PASSWORD_UPDATE_FAILED" },
      { status: 503 },
    );
  }
}
