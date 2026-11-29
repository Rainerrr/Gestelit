import { NextResponse } from "next/server";
import { createServiceSupabase } from "@/lib/supabase/client";
import { verifySalesPassword } from "@/lib/auth/session-token";
import {
  portalSessionResponse,
  assertSameOrigin,
  type PortalUser,
} from "@/lib/auth/portal-session";
import { landingForRole, PORTAL_ROLES } from "@/lib/auth/portal-policy";
import { checkSalesLoginRateLimit } from "@/lib/auth/sales-login-rate-limit";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const body = await request.json().catch(() => null);
    const email =
      typeof body?.email === "string"
        ? body.email.trim().toLowerCase().slice(0, 240)
        : "";
    const password = typeof body?.password === "string" ? body.password : "";
    if (!email || !password || password.length > 256)
      return NextResponse.json(
        { error: "EMAIL_PASSWORD_REQUIRED" },
        { status: 400 },
      );
    const rate = await checkSalesLoginRateLimit(request, email, "check");
    if (!rate.allowed)
      return NextResponse.json(
        { error: "SALES_LOGIN_RATE_LIMITED" },
        {
          status: 429,
          headers: { "Retry-After": String(rate.retryAfterSeconds) },
        },
      );
    const db = createServiceSupabase();
    const { data, error } = await db
      .from("sales_users")
      .select(
        "id,email,full_name,phone,is_active,password_hash,portal_role,session_version",
      )
      .eq("email", email)
      .maybeSingle();
    if (error) throw error;
    if (
      !data?.is_active ||
      !PORTAL_ROLES.includes(data.portal_role) ||
      !verifySalesPassword(password, data.password_hash)
    ) {
      await checkSalesLoginRateLimit(request, email, "failure");
      return NextResponse.json(
        { error: "INVALID_EMAIL_OR_PASSWORD" },
        { status: 401 },
      );
    }
    await checkSalesLoginRateLimit(request, email, "success");
    await db
      .from("sales_users")
      .update({ last_login_at: new Date().toISOString() })
      .eq("id", data.id);
    const user: PortalUser = {
      id: data.id,
      email: data.email,
      full_name: data.full_name,
      phone: data.phone,
      is_active: data.is_active,
      portal_role: data.portal_role,
      session_version: data.session_version,
    };
    return portalSessionResponse(
      { user, redirectTo: landingForRole(user.portal_role) },
      user as PortalUser,
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error && error.message === "ORIGIN_FORBIDDEN"
            ? "FORBIDDEN"
            : "AUTHORIZATION_UNAVAILABLE",
      },
      {
        status:
          error instanceof Error && error.message === "ORIGIN_FORBIDDEN"
            ? 403
            : 503,
      },
    );
  }
}
