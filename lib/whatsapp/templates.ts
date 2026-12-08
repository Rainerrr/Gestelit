import { getVerifiedWhatsAppPhone } from "@/lib/data/whatsapp";
import { whatsAppOtpText } from "@/lib/whatsapp/messages";
import { sendWhatsAppTemplate, sendWhatsAppText, type WhatsAppSendResult } from "@/lib/whatsapp/send";

/**
 * Business-initiated WhatsApp messages need templates pre-approved by Meta. The template
 * names come from env so the client's Meta account can name them freely:
 *   WHATSAPP_OTP_TEMPLATE        authentication template, body {{1}} = code
 *   WHATSAPP_FOLLOWUP_TEMPLATE   S4: body {{1}} = name, {{2}} = count, {{3}} = first customers
 *   WHATSAPP_QUOTE_TEMPLATE      S3: body {{1}} = name, {{2}} = count, {{3}} = first quotes
 * Without a template name the plain text goes out (works only inside the 24-hour window).
 * All of these go to the staff member's own verified number; never to a customer.
 */
export async function sendWhatsAppOtp(userId: string, phoneE164: string, code: string) {
  const template = process.env.WHATSAPP_OTP_TEMPLATE;
  if (template)
    return sendWhatsAppTemplate({ to: phoneE164, userId, purpose: "otp", template, params: [code], buttonParam: code, summary: "קוד אימות" });
  return sendWhatsAppText({ to: phoneE164, userId, purpose: "otp", body: whatsAppOtpText(code) });
}

export type ReminderItem = { label: string; detail?: string | null };

function preview(items: ReminderItem[], max = 5) {
  const shown = items.slice(0, max).map((item) => `• ${item.label}${item.detail ? ` — ${item.detail}` : ""}`);
  return items.length > max ? [...shown, `ועוד ${items.length - max}`] : shown;
}

/** S4 follow-ups due today or overdue, and S3 quotes still unchanged (Q4 cadence decides when). */
export function buildReminderText(kind: "followups" | "quotes", name: string, items: ReminderItem[]) {
  const heading =
    kind === "followups"
      ? `בוקר טוב ${name}, יש לך ${items.length} פולואפים להיום או באיחור:`
      : `בוקר טוב ${name}, ${items.length} הצעות מחיר עדיין מחכות לעדכון סטטוס:`;
  return [heading, ...preview(items), "", "לעדכון: מסך המכירות בגסטליט."].join("\n");
}

export async function sendStaffReminder(input: {
  userId: string;
  name: string;
  kind: "followups" | "quotes";
  items: ReminderItem[];
}): Promise<WhatsAppSendResult | { sent: false; reason: "not_linked" | "empty" }> {
  if (!input.items.length) return { sent: false, reason: "empty" };
  const phone = await getVerifiedWhatsAppPhone(input.userId);
  if (!phone) return { sent: false, reason: "not_linked" };
  const text = buildReminderText(input.kind, input.name, input.items);
  const template = input.kind === "followups" ? process.env.WHATSAPP_FOLLOWUP_TEMPLATE : process.env.WHATSAPP_QUOTE_TEMPLATE;
  if (template)
    return sendWhatsAppTemplate({
      to: phone,
      userId: input.userId,
      purpose: "notice",
      template,
      params: [input.name, String(input.items.length), input.items.slice(0, 3).map((item) => item.label).join(", ")],
      summary: text,
    });
  return sendWhatsAppText({ to: phone, userId: input.userId, purpose: "notice", body: text });
}
