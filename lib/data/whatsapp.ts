import crypto from "node:crypto";
import { createServiceSupabase } from "@/lib/supabase/client";
import { PORTAL_ROLES, type PortalRole } from "@/lib/auth/portal-policy";

/** A phone that belongs to a verified, unrevoked link of an active portal user. */
export type WhatsAppSender = {
  linkId: string;
  userId: string;
  fullName: string;
  role: PortalRole;
  phoneE164: string;
  aiSessionId: string | null;
};

export type WhatsAppLinkStatus =
  | { state: "none" }
  | { state: "pending"; phoneSuffix: string; expiresAt: string | null }
  | { state: "linked"; phoneSuffix: string; verifiedAt: string };

export type WhatsAppPurpose =
  | "reply"
  | "refusal"
  | "rate_limited"
  | "otp"
  | "notice"
  | "error"
  | "unsupported";

function otpSecret() {
  const dedicated =
    process.env.WHATSAPP_OTP_SECRET ??
    process.env.PORTAL_SESSION_SECRET ??
    process.env.ADMIN_SESSION_SECRET;
  if (dedicated) return dedicated;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey || serviceKey.length < 32) throw new Error("WHATSAPP_OTP_SECRET_MISSING");
  return crypto.createHmac("sha256", serviceKey).update("gestelit:whatsapp-otp:v1").digest("hex");
}

export function generateWhatsAppOtp() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
}

/** Keyed hash: a leaked table row cannot be brute-forced offline into the 6-digit code. */
export function hashWhatsAppOtp(userId: string, code: string) {
  return crypto
    .createHmac("sha256", otpSecret())
    .update(`${userId}:${code.trim()}`)
    .digest("hex");
}

const firstRow = <T>(data: unknown): T | null =>
  (Array.isArray(data) ? data[0] : data) as T | null;

export async function startWhatsAppLink(userId: string, phoneE164: string, otpHash: string) {
  const { data, error } = await createServiceSupabase().rpc("whatsapp_link_start", {
    p_user: userId,
    p_phone: phoneE164,
    p_otp_hash: otpHash,
    p_ttl_seconds: 600,
  });
  if (error) throw new Error("WHATSAPP_LINK_UNAVAILABLE");
  const row = firstRow<{ status: string; link_id: string | null }>(data);
  return (row?.status ?? "unavailable") as
    | "started"
    | "already_linked"
    | "phone_in_use"
    | "too_many"
    | "inactive";
}

export async function verifyWhatsAppLink(userId: string, otpHash: string) {
  const { data, error } = await createServiceSupabase().rpc("whatsapp_link_verify", {
    p_user: userId,
    p_otp_hash: otpHash,
  });
  if (error) throw new Error("WHATSAPP_LINK_UNAVAILABLE");
  const row = firstRow<{ status: string }>(data);
  return (row?.status ?? "no_pending") as "verified" | "wrong_code" | "expired" | "no_pending";
}

export async function revokeWhatsAppLink(actorId: string, userId: string) {
  const { data, error } = await createServiceSupabase().rpc("whatsapp_link_revoke", {
    p_actor: actorId,
    p_user: userId,
  });
  if (error) throw new Error(error.message?.includes("FORBIDDEN") ? "FORBIDDEN" : "WHATSAPP_LINK_UNAVAILABLE");
  return data === true;
}

export async function getWhatsAppLinkStatus(userId: string): Promise<WhatsAppLinkStatus> {
  const { data, error } = await createServiceSupabase()
    .from("portal_whatsapp_links")
    .select("phone_e164,verified_at,otp_expires_at")
    .eq("user_id", userId)
    .is("revoked_at", null)
    .maybeSingle();
  if (error) throw new Error("WHATSAPP_LINK_UNAVAILABLE");
  if (!data) return { state: "none" };
  const phoneSuffix = String(data.phone_e164).slice(-4);
  if (data.verified_at) return { state: "linked", phoneSuffix, verifiedAt: data.verified_at };
  if (!data.otp_expires_at || Date.parse(data.otp_expires_at) <= Date.now()) return { state: "none" };
  return { state: "pending", phoneSuffix, expiresAt: data.otp_expires_at };
}

/**
 * The phone's owner, or null. Only a verified, unrevoked link of an active user with a
 * known portal role counts. Identity always comes from this lookup, never from the message.
 */
export async function resolveWhatsAppSender(phoneE164: string): Promise<WhatsAppSender | null> {
  const supabase = createServiceSupabase();
  const link = await supabase
    .from("portal_whatsapp_links")
    .select("id,user_id,phone_e164,verified_at,ai_session_id")
    .eq("phone_e164", phoneE164)
    .is("revoked_at", null)
    .not("verified_at", "is", null)
    .maybeSingle();
  if (link.error) throw new Error("WHATSAPP_LINK_UNAVAILABLE");
  if (!link.data?.verified_at) return null;
  const user = await supabase
    .from("sales_users")
    .select("id,full_name,is_active,portal_role")
    .eq("id", link.data.user_id)
    .maybeSingle();
  if (user.error) throw new Error("WHATSAPP_LINK_UNAVAILABLE");
  if (!user.data?.is_active || !PORTAL_ROLES.includes(user.data.portal_role)) return null;
  return {
    linkId: String(link.data.id),
    userId: String(user.data.id),
    fullName: String(user.data.full_name ?? ""),
    role: user.data.portal_role as PortalRole,
    phoneE164: String(link.data.phone_e164),
    aiSessionId: link.data.ai_session_id ? String(link.data.ai_session_id) : null,
  };
}

/** Pending (unverified) link of this user on this phone: the only place a code may go. */
export async function hasPendingWhatsAppLink(userId: string, phoneE164: string) {
  const { data, error } = await createServiceSupabase()
    .from("portal_whatsapp_links")
    .select("id,otp_expires_at")
    .eq("user_id", userId)
    .eq("phone_e164", phoneE164)
    .is("revoked_at", null)
    .is("verified_at", null)
    .maybeSingle();
  if (error) throw new Error("WHATSAPP_LINK_UNAVAILABLE");
  return Boolean(data?.otp_expires_at && Date.parse(data.otp_expires_at) > Date.now());
}

export async function setWhatsAppAiSession(linkId: string, sessionId: string | null) {
  const { error } = await createServiceSupabase()
    .from("portal_whatsapp_links")
    .update({ ai_session_id: sessionId, updated_at: new Date().toISOString() })
    .eq("id", linkId)
    .is("revoked_at", null);
  if (error) console.warn("WHATSAPP_AI_SESSION_SAVE_FAILED");
}

export type InboundRecord = {
  inserted: boolean;
  recent10Min: number;
  recentDay: number;
  refusalsDay: number;
};

export async function recordWhatsAppInbound(input: {
  phoneE164: string;
  waMessageId: string;
  userId: string | null;
  body: string;
}): Promise<InboundRecord> {
  const { data, error } = await createServiceSupabase().rpc("whatsapp_record_inbound", {
    p_phone: input.phoneE164,
    p_wa_message_id: input.waMessageId,
    p_user: input.userId,
    p_body: input.body,
  });
  if (error) throw new Error("WHATSAPP_HISTORY_UNAVAILABLE");
  const row = firstRow<{ inserted: boolean; recent_10min: number; recent_day: number; refusals_day: number }>(data);
  return {
    inserted: row?.inserted === true,
    recent10Min: Number(row?.recent_10min ?? 0),
    recentDay: Number(row?.recent_day ?? 0),
    refusalsDay: Number(row?.refusals_day ?? 0),
  };
}

export async function recordWhatsAppOutbound(input: {
  phoneE164: string;
  userId: string | null;
  purpose: WhatsAppPurpose;
  status: "sent" | "not_sent_disabled" | "failed";
  body: string | null;
}) {
  const { error } = await createServiceSupabase()
    .from("whatsapp_messages")
    .insert({
      phone_e164: input.phoneE164,
      user_id: input.userId,
      direction: "out",
      purpose: input.purpose,
      status: input.status,
      // Codes are never stored; replies to staff keep their text as the conversation.
      body: input.purpose === "otp" ? null : input.body?.slice(0, 8000) ?? null,
    });
  if (error) console.warn("WHATSAPP_HISTORY_WRITE_FAILED");
}

/** The last turns of this staff member's WhatsApp conversation (last 24 hours, max 8). */
export async function loadWhatsAppHistory(userId: string, phoneE164: string) {
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const { data, error } = await createServiceSupabase()
    .from("whatsapp_messages")
    .select("direction,purpose,body,created_at")
    .eq("user_id", userId)
    .eq("phone_e164", phoneE164)
    .in("purpose", ["chat", "reply"])
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(9);
  if (error) return [];
  return (data ?? [])
    .slice(1) // the newest row is the message being answered now
    .reverse()
    .filter((row) => typeof row.body === "string" && row.body.trim())
    .map((row) => ({
      role: (row.direction === "in" ? "user" : "assistant") as "user" | "assistant",
      content: String(row.body).slice(0, 3000),
    }));
}

/** The verified WhatsApp number of an active staff user, or null (reminders go only here). */
export async function getVerifiedWhatsAppPhone(userId: string) {
  const { data, error } = await createServiceSupabase()
    .from("portal_whatsapp_links")
    .select("phone_e164")
    .eq("user_id", userId)
    .is("revoked_at", null)
    .not("verified_at", "is", null)
    .maybeSingle();
  if (error) throw new Error("WHATSAPP_LINK_UNAVAILABLE");
  return data?.phone_e164 ? String(data.phone_e164) : null;
}
