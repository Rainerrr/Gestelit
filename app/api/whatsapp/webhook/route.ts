import { NextResponse } from "next/server";
import { isWhatsAppEnabled } from "@/lib/whatsapp/config";
import { processWhatsAppInbound } from "@/lib/whatsapp/inbound";
import { extractInboundMessages } from "@/lib/whatsapp/payload";
import { createWhatsAppDeps, scheduleWhatsAppWork } from "@/lib/whatsapp/runtime";
import { verifyMetaSignature, verifySubscription } from "@/lib/whatsapp/signature";

export const dynamic = "force-dynamic";
const MAX_BODY_BYTES = 1_000_000; // Meta's message webhooks are a few KB.

const disabled = () =>
  NextResponse.json({ error: "WHATSAPP_DISABLED" }, { status: 404, headers: { "Cache-Control": "no-store" } });

/** Meta's one-time subscription check. */
export async function GET(request: Request) {
  if (!isWhatsAppEnabled()) return disabled();
  const challenge = verifySubscription(new URL(request.url).searchParams, process.env.WHATSAPP_VERIFY_TOKEN);
  if (challenge === null) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" } });
}

/** Inbound messages. Signed by Meta with the app secret; anything unsigned is dropped. */
export async function POST(request: Request) {
  if (!isWhatsAppEnabled()) return disabled();
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES)
    return NextResponse.json({ error: "PAYLOAD_TOO_LARGE" }, { status: 413 });
  const raw = await request.text();
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES)
    return NextResponse.json({ error: "PAYLOAD_TOO_LARGE" }, { status: 413 });
  if (!verifyMetaSignature(raw, request.headers.get("x-hub-signature-256"), process.env.WHATSAPP_APP_SECRET))
    return NextResponse.json({ error: "INVALID_SIGNATURE" }, { status: 401 });
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "INVALID_PAYLOAD" }, { status: 400 });
  }
  const messages = extractInboundMessages(payload);
  if (messages.length) {
    scheduleWhatsAppWork(async () => {
      const deps = createWhatsAppDeps();
      for (const message of messages) {
        try {
          await processWhatsAppInbound(message, deps);
        } catch (error) {
          // One bad message never drops the rest; no content or number in the log.
          console.error("WHATSAPP_INBOUND_FAILED", { code: error instanceof Error ? error.message.slice(0, 80) : "unknown" });
        }
      }
    });
  }
  return NextResponse.json({ received: messages.length }, { headers: { "Cache-Control": "no-store" } });
}
