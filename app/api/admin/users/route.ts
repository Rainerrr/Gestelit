import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { invalidateAuthCache } from "@/lib/auth/auth-cache";
import {
  requireAdminPassword,
  createErrorResponse,
} from "@/lib/auth/permissions";
import {
  assertSameOrigin,
  publicRequestOrigin,
} from "@/lib/auth/portal-session";
import { hashSalesPassword } from "@/lib/auth/session-token";
import { createServiceSupabase } from "@/lib/supabase/client";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    await requireAdminPassword(request);
    const db = createServiceSupabase();
    const [users, roles, invites, audit] = await Promise.all([
      db
        .from("sales_users")
        .select("id,email,full_name,is_active,portal_role,last_login_at")
        .order("full_name"),
      db
        .from("sales_user_roles")
        .select("sales_user_id,role_key")
        .lte("valid_from", new Date().toISOString())
        .is("valid_to", null),
      db
        .from("portal_invitations")
        .select("user_id,expires_at,accepted_at")
        .is("accepted_at", null)
        .gt("expires_at", new Date().toISOString()),
      db
        .from("portal_access_audit")
        .select("id,actor_id,target_id,action,details,created_at")
        .order("created_at", { ascending: false })
        .limit(50),
    ]);
    if ([users, roles, invites, audit].some((r) => r.error))
      throw Error("USERS_UNAVAILABLE");
    return NextResponse.json(
      {
        users: users.data?.map((u) => ({
          ...u,
          sales_level: roles.data?.some(
            (r) => r.sales_user_id === u.id && r.role_key === "sales_manager",
          )
            ? "sales_manager"
            : "sales_rep",
          invitation_pending: invites.data?.some((i) => i.user_id === u.id),
        })),
        audit: audit.data,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return createErrorResponse(e);
  }
}
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const { user } = await requireAdminPassword(request);
    const body = await request.json();
    if (
      !body ||
      typeof body.email !== "string" ||
      typeof body.full_name !== "string" ||
      typeof body.is_active !== "boolean"
    )
      return NextResponse.json({ error: "INVALID_USER" }, { status: 400 });
    const token =
      body.invite === true || !body.id
        ? crypto.randomBytes(32).toString("base64url")
        : null;
    const { data, error } = await createServiceSupabase().rpc(
      "manage_portal_user",
      {
        actor: user.id,
        target: body.id ?? null,
        user_email: body.email,
        user_name: body.full_name,
        new_role: body.portal_role,
        active: body.is_active,
        sales_level: body.sales_level ?? "sales_rep",
        invite_hash: token
          ? crypto.createHash("sha256").update(token).digest("hex")
          : null,
        initial_hash: token
          ? hashSalesPassword(crypto.randomBytes(48).toString("base64url"))
          : null,
      },
    );
    // Role, activity, sales level or session_version may have changed: the next request reads the rows again.
    invalidateAuthCache();
    if (error)
      return NextResponse.json(
        {
          error:
            error.code === "23505"
              ? "EMAIL_EXISTS"
              : error.message.includes("CANNOT_REMOVE_OWN_ADMIN")
                ? "CANNOT_REMOVE_OWN_ADMIN"
                : "USER_UPDATE_FAILED",
        },
        { status: 400 },
      );
    // Delivery is explicit: show a copyable link and an email draft. Never claim mail was sent.
    return NextResponse.json(
      {
        id: data,
        invitationUrl: token
          ? `${publicRequestOrigin(request)}/activate#${token}`
          : null,
        emailSent: false,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return createErrorResponse(e);
  }
}
