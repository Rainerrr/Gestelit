import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { invalidateAuthCache } from "@/lib/auth/auth-cache";
import { assertSameOrigin } from "@/lib/auth/portal-session";
import { hashSalesPassword } from "@/lib/auth/session-token";
import { createServiceSupabase } from "@/lib/supabase/client";
import { checkSalesLoginRateLimit } from "@/lib/auth/sales-login-rate-limit";
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const body = await request.json();
    if (
      typeof body?.token !== "string" ||
      !/^[A-Za-z0-9_-]{43}$/.test(body.token) ||
      typeof body.password !== "string" ||
      body.password.length < 12 ||
      body.password.length > 256
    )
      return NextResponse.json(
        { error: "INVALID_ACTIVATION" },
        { status: 400 },
      );
    const rate = await checkSalesLoginRateLimit(
      request,
      "activation",
      "failure",
    );
    if (!rate.allowed)
      return NextResponse.json({ error: "RATE_LIMITED" }, { status: 429 });
    const { error } = await createServiceSupabase().rpc(
      "accept_portal_invitation",
      {
        invite_hash: crypto
          .createHash("sha256")
          .update(body.token)
          .digest("hex"),
        new_password_hash: hashSalesPassword(body.password),
      },
    );
    invalidateAuthCache();
    if (error)
      return NextResponse.json(
        { error: "INVITATION_INVALID" },
        { status: 400 },
      );
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json(
      { error: "ACTIVATION_UNAVAILABLE" },
      { status: 503 },
    );
  }
}
