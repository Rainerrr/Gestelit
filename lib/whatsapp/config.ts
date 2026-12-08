/**
 * WhatsApp "גסטליט" (plan 4.1 / S7) is built but OFF until the client has a number and a
 * Meta Business account (Q13). It is on only when WHATSAPP_ENABLED is "1" or "true" AND
 * every credential is present. Anything less means: webhook 404, nothing is ever sent.
 *
 * Env: WHATSAPP_ENABLED, WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_APP_SECRET
 * (X-Hub-Signature-256), WHATSAPP_VERIFY_TOKEN (Meta's one-time GET), optional
 * WHATSAPP_GRAPH_URL (a local stand-in of Meta), WHATSAPP_OTP_TEMPLATE / WHATSAPP_TEMPLATE_LANG.
 */
const REQUIRED = [
  "WHATSAPP_TOKEN",
  "WHATSAPP_PHONE_NUMBER_ID",
  "WHATSAPP_APP_SECRET",
  "WHATSAPP_VERIFY_TOKEN",
] as const;

export function isWhatsAppEnabled(env: NodeJS.ProcessEnv = process.env) {
  const flag = (env.WHATSAPP_ENABLED ?? "").trim().toLowerCase();
  if (flag !== "1" && flag !== "true") return false;
  return REQUIRED.every((key) => Boolean(env[key]?.trim()));
}

export function whatsAppGraphUrl(env: NodeJS.ProcessEnv = process.env) {
  return (env.WHATSAPP_GRAPH_URL || "https://graph.facebook.com/v21.0").replace(
    /\/+$/,
    "",
  );
}

/** Per-phone inbound limits, persisted in whatsapp_messages (survive restarts and instances). */
export function whatsAppLimits(env: NodeJS.ProcessEnv = process.env) {
  const num = (value: string | undefined, fallback: number) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
  };
  return {
    per10Minutes: num(env.WHATSAPP_LIMIT_PER_10_MIN, 10),
    perDay: num(env.WHATSAPP_LIMIT_PER_DAY, 100),
    refusalsPerDay: 1,
  };
}
