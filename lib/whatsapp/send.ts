import { isWhatsAppEnabled, whatsAppGraphUrl } from "@/lib/whatsapp/config";
import { chunkWhatsAppText } from "@/lib/whatsapp/format";
import { FIXED_UNVERIFIED_TEXTS } from "@/lib/whatsapp/messages";
import { graphRecipient, maskPhone } from "@/lib/whatsapp/phone";
import {
  hasPendingWhatsAppLink,
  recordWhatsAppOutbound,
  resolveWhatsAppSender,
  type WhatsAppPurpose,
} from "@/lib/data/whatsapp";

/**
 * The only way anything leaves Gestelit on WhatsApp.
 *
 * Recipient rule (never to customers): a message goes only to
 *  - a verified, unrevoked link of an active staff user (replies, notices, reminders), or
 *  - the pending link of the user who asked for a code (purpose "otp"), or
 *  - any sender, but only one of the fixed, data-free refusal texts (purpose "refusal" /
 *    "rate_limited"), and only as a reply to a message that number just sent.
 * Customers have no portal account and so can never hold a link.
 *
 * When WhatsApp is disabled this logs a notice and sends nothing.
 */
export type WhatsAppSendResult =
  | { sent: true; parts: number }
  | { sent: false; reason: "disabled" | "recipient_not_allowed" | "invalid_text" | "failed" };

type SendInput = {
  to: string; // E.164
  body: string;
  purpose: WhatsAppPurpose;
  userId?: string | null;
};

async function recipientAllowed(input: SendInput) {
  if (input.purpose === "refusal" || input.purpose === "rate_limited")
    return FIXED_UNVERIFIED_TEXTS.has(input.body);
  if (input.purpose === "otp")
    return Boolean(input.userId) && (await hasPendingWhatsAppLink(input.userId!, input.to));
  const sender = await resolveWhatsAppSender(input.to);
  return Boolean(sender && (!input.userId || sender.userId === input.userId));
}

async function postToGraph(body: Record<string, unknown>) {
  const response = await fetch(
    `${whatsAppGraphUrl()}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ messaging_product: "whatsapp", ...body }),
      signal: AbortSignal.timeout(15_000),
    },
  );
  if (!response.ok) throw new Error(`WHATSAPP_HTTP_${response.status}`);
}

export async function sendWhatsAppText(input: SendInput): Promise<WhatsAppSendResult> {
  const body = input.body?.trim();
  if (!body) return { sent: false, reason: "invalid_text" };
  if (!(await recipientAllowed({ ...input, body }))) {
    console.warn("WHATSAPP_RECIPIENT_REFUSED", { to: maskPhone(input.to), purpose: input.purpose });
    return { sent: false, reason: "recipient_not_allowed" };
  }
  if (!isWhatsAppEnabled()) {
    console.info("WHATSAPP_DISABLED: message not sent", { to: maskPhone(input.to), purpose: input.purpose });
    await recordWhatsAppOutbound({ phoneE164: input.to, userId: input.userId ?? null, purpose: input.purpose, status: "not_sent_disabled", body });
    return { sent: false, reason: "disabled" };
  }
  const parts = chunkWhatsAppText(body);
  try {
    for (const part of parts)
      await postToGraph({
        recipient_type: "individual",
        to: graphRecipient(input.to),
        type: "text",
        text: { body: part, preview_url: false },
      });
  } catch (error) {
    console.error("WHATSAPP_SEND_FAILED", { to: maskPhone(input.to), purpose: input.purpose, code: error instanceof Error ? error.message : "unknown" });
    await recordWhatsAppOutbound({ phoneE164: input.to, userId: input.userId ?? null, purpose: input.purpose, status: "failed", body });
    return { sent: false, reason: "failed" };
  }
  await recordWhatsAppOutbound({ phoneE164: input.to, userId: input.userId ?? null, purpose: input.purpose, status: "sent", body });
  return { sent: true, parts: parts.length };
}

/**
 * A pre-approved Meta template (needed for anything outside WhatsApp's 24-hour window:
 * codes and reminders). Same recipient rule as sendWhatsAppText.
 */
export async function sendWhatsAppTemplate(input: {
  to: string;
  userId: string;
  purpose: "otp" | "notice";
  template: string;
  params: string[];
  /** The plain text recorded in history (never the code itself for "otp"). */
  summary: string;
  /** Authentication templates repeat the code in a copy-code button. */
  buttonParam?: string;
}): Promise<WhatsAppSendResult> {
  if (!(await recipientAllowed({ to: input.to, body: input.summary, purpose: input.purpose, userId: input.userId }))) {
    console.warn("WHATSAPP_RECIPIENT_REFUSED", { to: maskPhone(input.to), purpose: input.purpose });
    return { sent: false, reason: "recipient_not_allowed" };
  }
  if (!isWhatsAppEnabled()) {
    console.info("WHATSAPP_DISABLED: template not sent", { to: maskPhone(input.to), purpose: input.purpose, template: input.template });
    await recordWhatsAppOutbound({ phoneE164: input.to, userId: input.userId, purpose: input.purpose, status: "not_sent_disabled", body: input.summary });
    return { sent: false, reason: "disabled" };
  }
  const components: Array<Record<string, unknown>> = [
    { type: "body", parameters: input.params.map((text) => ({ type: "text", text })) },
  ];
  if (input.buttonParam)
    components.push({ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: input.buttonParam }] });
  try {
    await postToGraph({
      to: graphRecipient(input.to),
      type: "template",
      template: { name: input.template, language: { code: process.env.WHATSAPP_TEMPLATE_LANG || "he" }, components },
    });
  } catch (error) {
    console.error("WHATSAPP_SEND_FAILED", { to: maskPhone(input.to), purpose: input.purpose, code: error instanceof Error ? error.message : "unknown" });
    await recordWhatsAppOutbound({ phoneE164: input.to, userId: input.userId, purpose: input.purpose, status: "failed", body: input.summary });
    return { sent: false, reason: "failed" };
  }
  await recordWhatsAppOutbound({ phoneE164: input.to, userId: input.userId, purpose: input.purpose, status: "sent", body: input.summary });
  return { sent: true, parts: 1 };
}
