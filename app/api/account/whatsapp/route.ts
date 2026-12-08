import { NextResponse } from "next/server";
import { assertSameOrigin, getPortalSessionUser } from "@/lib/auth/portal-session";
import {
  generateWhatsAppOtp,
  getWhatsAppLinkStatus,
  hashWhatsAppOtp,
  revokeWhatsAppLink,
  startWhatsAppLink,
  verifyWhatsAppLink,
} from "@/lib/data/whatsapp";
import { isWhatsAppEnabled } from "@/lib/whatsapp/config";
import { normalizePhoneE164 } from "@/lib/whatsapp/phone";
import { sendWhatsAppOtp } from "@/lib/whatsapp/templates";

export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "no-store" };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: noStore });

async function signedInUser(request: Request, mutate: boolean) {
  if (mutate) assertSameOrigin(request);
  return getPortalSessionUser();
}

function failure(error: unknown) {
  const code = error instanceof Error ? error.message : "";
  if (code === "ORIGIN_FORBIDDEN") return json({ error: "FORBIDDEN" }, 403);
  console.error("WHATSAPP_ACCOUNT_FAILED", { code: code.slice(0, 80) });
  return json({ error: "WHATSAPP_UNAVAILABLE" }, 503);
}

/** The signed-in user's own link: none / pending / linked (last four digits only). */
export async function GET(request: Request) {
  try {
    const user = await signedInUser(request, false);
    if (!user) return json({ error: "UNAUTHORIZED" }, 401);
    return json({ enabled: isWhatsAppEnabled(), link: await getWhatsAppLinkStatus(user.id) });
  } catch (error) {
    return failure(error);
  }
}

/** { action: "start", phone } sends a 6-digit code; { action: "verify", code } completes the link. */
export async function POST(request: Request) {
  try {
    const user = await signedInUser(request, true);
    if (!user) return json({ error: "UNAUTHORIZED" }, 401);
    const body = await request.json().catch(() => null);
    if (body?.action === "start") {
      const phone = normalizePhoneE164(body.phone);
      if (!phone) return json({ error: "INVALID_PHONE" }, 400);
      const code = generateWhatsAppOtp();
      const status = await startWhatsAppLink(user.id, phone, hashWhatsAppOtp(user.id, code));
      if (status !== "started") {
        const http = status === "too_many" ? 429 : status === "inactive" ? 401 : 409;
        return json({ error: status.toUpperCase() }, http);
      }
      const sent = await sendWhatsAppOtp(user.id, phone, code);
      // Local development only: with WhatsApp off, the code is printed to the server console
      // so the flow can be tried end to end. Never in production.
      if (!sent.sent && sent.reason === "disabled" && process.env.NODE_ENV !== "production")
        console.info("WHATSAPP_DEV_OTP", { code });
      return json({
        link: await getWhatsAppLinkStatus(user.id),
        codeSent: sent.sent,
        reason: sent.sent ? null : sent.reason,
      });
    }
    if (body?.action === "verify") {
      const code = typeof body.code === "string" ? body.code.replace(/\s/g, "") : "";
      if (!/^[0-9]{6}$/.test(code)) return json({ error: "INVALID_CODE" }, 400);
      const status = await verifyWhatsAppLink(user.id, hashWhatsAppOtp(user.id, code));
      if (status !== "verified")
        return json({ error: status.toUpperCase(), link: await getWhatsAppLinkStatus(user.id) }, status === "wrong_code" ? 400 : 410);
      return json({ link: await getWhatsAppLinkStatus(user.id) });
    }
    return json({ error: "INVALID_ACTION" }, 400);
  } catch (error) {
    return failure(error);
  }
}

/** Disconnect the user's own number (pending or verified). Takes effect on the next message. */
export async function DELETE(request: Request) {
  try {
    const user = await signedInUser(request, true);
    if (!user) return json({ error: "UNAUTHORIZED" }, 401);
    await revokeWhatsAppLink(user.id, user.id);
    return json({ link: await getWhatsAppLinkStatus(user.id) });
  } catch (error) {
    return failure(error);
  }
}
