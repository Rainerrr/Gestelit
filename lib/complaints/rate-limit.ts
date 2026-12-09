import { createHmac } from "node:crypto";
import { createServiceSupabase } from "@/lib/supabase/client";

import { clientIp } from "@/lib/auth/client-ip";

// Public complaint form limits, all on the existing hashed-key limiter:
//  - per client IP (from a header the caller cannot set, lib/auth/client-ip.ts);
//  - a global cap per hour across all senders, so rotating addresses cannot flood the
//    complaint table and the admin bell;
//  - a global daily cap on photo uploads, so the private bucket cannot be filled.
// The IP itself is never stored, and no hash is written to a complaint row. The day or
// hour is part of each key so hashes cannot be linked across windows.
export const COMPLAINT_RATE_LIMIT = { submissions: 10, windowSeconds: 900 };
export const COMPLAINT_GLOBAL_LIMIT = { submissions: 60, windowSeconds: 3600 };
export const COMPLAINT_PHOTO_DAILY_LIMIT = { photos: 50, windowSeconds: 86400 };

export const complaintRequestIp = clientIp;

export const complaintRateLimitKey = (
  ip: string,
  now: Date,
  secret: string,
) =>
  createHmac("sha256", secret)
    .update(`employee-complaint:v1:${now.toISOString().slice(0, 10)}:${ip}`)
    .digest("hex");

export const complaintGlobalKey = (now: Date, secret: string) =>
  createHmac("sha256", secret)
    .update(`employee-complaint:global:v1:${now.toISOString().slice(0, 13)}`)
    .digest("hex");

export const complaintPhotoKey = (now: Date, secret: string) =>
  createHmac("sha256", secret)
    .update(`employee-complaint:photos:v1:${now.toISOString().slice(0, 10)}`)
    .digest("hex");

const rateLimitSecret = () =>
  process.env.COMPLAINT_RATE_LIMIT_SECRET ??
  process.env.PORTAL_SESSION_SECRET ??
  process.env.ADMIN_SESSION_SECRET ??
  process.env.SUPABASE_SERVICE_ROLE_KEY ??
  "gestelit-local-dev";

type Bucket = { allowed: boolean; retryAfterSeconds: number };

// The limiter blocks on the Nth recorded attempt, so N+1 allows N.
async function consume(key: string, allowed: number, windowSeconds: number): Promise<Bucket> {
  const { data, error } = await createServiceSupabase().rpc(
    "consume_sales_login_rate_limit",
    {
      p_key_hash: key,
      p_action: "failure",
      p_limit: allowed + 1,
      p_window_seconds: windowSeconds,
      p_block_seconds: windowSeconds,
    },
  );
  if (error) throw new Error("COMPLAINT_RATE_LIMIT_UNAVAILABLE");
  const row = Array.isArray(data) ? data[0] : data;
  return {
    allowed: row?.allowed === true,
    retryAfterSeconds: Math.max(1, Number(row?.retry_after_seconds ?? 1)),
  };
}

/**
 * Counts one submission attempt against each bucket in turn (per IP, global, photos
 * when a photo is attached) and stops at the first bucket that refuses.
 */
export async function consumeComplaintRateLimit(
  request: Request,
  options: { hasPhoto?: boolean } = {},
): Promise<Bucket> {
  const now = new Date();
  const secret = rateLimitSecret();
  const perIp = await consume(
    complaintRateLimitKey(complaintRequestIp(request), now, secret),
    COMPLAINT_RATE_LIMIT.submissions,
    COMPLAINT_RATE_LIMIT.windowSeconds,
  );
  if (!perIp.allowed) return perIp;
  const global = await consume(
    complaintGlobalKey(now, secret),
    COMPLAINT_GLOBAL_LIMIT.submissions,
    COMPLAINT_GLOBAL_LIMIT.windowSeconds,
  );
  if (!global.allowed) return global;
  if (!options.hasPhoto) return global;
  return consume(
    complaintPhotoKey(now, secret),
    COMPLAINT_PHOTO_DAILY_LIMIT.photos,
    COMPLAINT_PHOTO_DAILY_LIMIT.windowSeconds,
  );
}
