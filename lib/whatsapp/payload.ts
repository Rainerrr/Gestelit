/** One inbound WhatsApp message from Meta's webhook, reduced to what the agent uses. */
export type WhatsAppInbound = {
  id: string;
  from: string; // digits only, as Meta sends it
  type: string;
  text: string;
};

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

function textOf(message: Record<string, unknown>): string {
  const type = String(message.type ?? "");
  if (type === "text") return String(asRecord(message.text).body ?? "");
  if (type === "button") return String(asRecord(message.button).text ?? "");
  if (type === "interactive") {
    const interactive = asRecord(message.interactive);
    const reply = asRecord(interactive.button_reply ?? interactive.list_reply);
    return String(reply.title ?? "");
  }
  return "";
}

/**
 * Every message in one delivery. Status callbacks (sent / delivered / read) carry no
 * "messages" array and are ignored. At most 20 messages per delivery are processed.
 */
export function extractInboundMessages(payload: unknown): WhatsAppInbound[] {
  const out: WhatsAppInbound[] = [];
  const root = asRecord(payload);
  if (root.object !== undefined && root.object !== "whatsapp_business_account") return out;
  for (const entry of asArray(root.entry)) {
    for (const change of asArray(asRecord(entry).changes)) {
      const value = asRecord(asRecord(change).value);
      for (const raw of asArray(value.messages)) {
        const message = asRecord(raw);
        const from = String(message.from ?? "").replace(/\D/g, "");
        const id = String(message.id ?? "").slice(0, 200);
        if (!from || !id) continue;
        out.push({
          id,
          from,
          type: String(message.type ?? "unknown").slice(0, 40),
          text: textOf(message).trim().slice(0, 4000),
        });
        if (out.length >= 20) return out;
      }
    }
  }
  return out;
}
