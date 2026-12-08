import { timingSafeEqual } from "node:crypto";

/**
 * Cron routes are called by the Render cron job with `Authorization: Bearer $CRON_SECRET`.
 * Fails closed: without a configured secret (at least 24 characters) every call is refused.
 */
export function isAuthorizedCronRequest(request: Request, configured = process.env.CRON_SECRET): boolean {
  // Trimmed: a secret pasted with a trailing newline must not refuse every call.
  const secret = configured?.trim();
  if (!secret || secret.length < 24) return false;
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) return false;
  const given = Buffer.from(match[1]);
  const expected = Buffer.from(secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
