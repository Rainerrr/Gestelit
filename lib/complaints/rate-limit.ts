import { createHmac } from "node:crypto";
import { createServiceSupabase } from "@/lib/supabase/client";

// Public complaint form limit: per client IP, a keyed hash only (the IP itself
// is never stored, and the hash is never written to a complaint row). The day
// is part of the key so hashes cannot be linked across days.
export const COMPLAINT_RATE_LIMIT = { submissions: 10, windowSeconds: 900 };

export const complaintRequestIp = (request: Request) =>
  request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
  request.headers.get("x-real-ip")?.trim() ||
  "unknown";

export const complaintRateLimitKey = (
  ip: string,
  now: Date,
  secret: string,
) =>
  createHmac("sha256", secret)
    .update(`employee-complaint:v1:${now.toISOString().slice(0, 10)}:${ip}`)
    .digest("hex");

const rateLimitSecret = () =>
  process.env.PORTAL_SESSION_SECRET ??
  process.env.ADMIN_SESSION_SECRET ??
  process.env.SUPABASE_SERVICE_ROLE_KEY ??
  "gestelit-local-dev";

/**
 * Counts one submission attempt. Reuses the existing hashed-key limiter
 * (consume_sales_login_rate_limit): each call records an attempt and the key is
 * blocked for the window once the limit is reached.
 */
export async function consumeComplaintRateLimit(request: Request) {
  const key = complaintRateLimitKey(
    complaintRequestIp(request),
    new Date(),
    rateLimitSecret(),
  );
  const { data, error } = await createServiceSupabase().rpc(
    "consume_sales_login_rate_limit",
    {
      p_key_hash: key,
      p_action: "failure",
      // The limiter blocks on the Nth recorded attempt, so N+1 allows N.
      p_limit: COMPLAINT_RATE_LIMIT.submissions + 1,
      p_window_seconds: COMPLAINT_RATE_LIMIT.windowSeconds,
      p_block_seconds: COMPLAINT_RATE_LIMIT.windowSeconds,
    },
  );
  if (error) throw new Error("COMPLAINT_RATE_LIMIT_UNAVAILABLE");
  const row = Array.isArray(data) ? data[0] : data;
  return {
    allowed: row?.allowed === true,
    retryAfterSeconds: Math.max(1, Number(row?.retry_after_seconds ?? 1)),
  };
}
