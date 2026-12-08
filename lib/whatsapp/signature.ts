import crypto from "node:crypto";

function safeEqual(left: string, right: string) {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Meta signs every webhook body with the app secret:
 *   X-Hub-Signature-256: sha256=<hex HMAC-SHA256 of the raw body>
 * The check runs on the exact raw bytes, before any JSON parsing.
 */
export function verifyMetaSignature(
  rawBody: string | Buffer,
  header: string | null | undefined,
  appSecret: string | undefined,
) {
  if (!appSecret || !header) return false;
  const match = /^sha256=([0-9a-f]{64})$/i.exec(header.trim());
  if (!match) return false;
  const expected = crypto
    .createHmac("sha256", appSecret)
    .update(rawBody)
    .digest("hex");
  return safeEqual(expected, match[1].toLowerCase());
}

/** Test and local stand-in helper: the header Meta would send for this body. */
export function signMetaBody(rawBody: string | Buffer, appSecret: string) {
  return `sha256=${crypto.createHmac("sha256", appSecret).update(rawBody).digest("hex")}`;
}

/** Meta's one-time GET when the webhook is configured: echo the challenge if the token is ours. */
export function verifySubscription(
  params: URLSearchParams,
  verifyToken: string | undefined,
): string | null {
  if (!verifyToken) return null;
  if (params.get("hub.mode") !== "subscribe") return null;
  const token = params.get("hub.verify_token") ?? "";
  if (!safeEqual(token, verifyToken)) return null;
  const challenge = params.get("hub.challenge") ?? "";
  return /^[A-Za-z0-9_-]{1,256}$/.test(challenge) ? challenge : null;
}
