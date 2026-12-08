import crypto from "node:crypto";

/**
 * Cron routes added for labour/attendance require `Authorization: Bearer <CRON_SECRET>`.
 * Without CRON_SECRET configured they stay disabled.
 */
export function cronAuthState(request: Request, env: Record<string, string | undefined> = process.env) {
  const secret = env.CRON_SECRET?.trim();
  if (!secret) return "disabled" as const;
  const header = request.headers.get("authorization") ?? "";
  const given = header.startsWith("Bearer ") ? header.slice(7) : "";
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? ("ok" as const) : ("unauthorized" as const);
}
