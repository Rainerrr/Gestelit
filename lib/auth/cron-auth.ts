import { isAuthorizedCronRequest } from "@/lib/auth/cron";

/**
 * Cron routes added for labour/attendance require `Authorization: Bearer <CRON_SECRET>`.
 * Without CRON_SECRET configured they stay disabled. The secret check itself is the one
 * shared rule in lib/auth/cron.ts (trimmed, at least 24 characters, case-insensitive
 * "Bearer"), so every cron route accepts or refuses the same secret.
 */
export function cronAuthState(request: Request, env: Record<string, string | undefined> = process.env) {
  const secret = env.CRON_SECRET?.trim();
  if (!secret) return "disabled" as const;
  return isAuthorizedCronRequest(request, secret) ? ("ok" as const) : ("unauthorized" as const);
}
