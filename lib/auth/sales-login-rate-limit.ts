import { createHash } from "node:crypto";
import { createServiceSupabase } from "@/lib/supabase/client";

/**
 * Both buckets must pass. The IP bucket is deliberately generous: a whole
 * office sits behind one NAT address, so a low IP limit let one person's
 * typos lock every colleague out. Brute force on a single account is still
 * capped by the account bucket. A successful login clears both.
 */
export const SALES_LOGIN_IP_FAILURE_LIMIT = 60;
export const SALES_LOGIN_ACCOUNT_FAILURE_LIMIT = 8;
export const SALES_LOGIN_WINDOW_SECONDS = 900;
export const SALES_LOGIN_BLOCK_SECONDS = 900;

type RateLimitAction = "check" | "failure" | "success";

export type SalesLoginRateLimitResult = {
  allowed: boolean;
  retryAfterSeconds: number;
};

function requestIp(request: Request) {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    || request.headers.get("x-real-ip")?.trim()
    || "unknown";
}

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

async function consume(
  keyHash: string,
  action: RateLimitAction,
  limit: number,
): Promise<SalesLoginRateLimitResult> {
  const supabase = createServiceSupabase();
  const { data, error } = await supabase.rpc("consume_sales_login_rate_limit", {
    p_key_hash: keyHash,
    p_action: action,
    p_limit: limit,
    p_window_seconds: SALES_LOGIN_WINDOW_SECONDS,
    p_block_seconds: SALES_LOGIN_BLOCK_SECONDS,
  });
  if (error) throw new Error("SALES_LOGIN_RATE_LIMIT_UNAVAILABLE");
  const row = Array.isArray(data) ? data[0] : data;
  return {
    allowed: row?.allowed === true,
    retryAfterSeconds: Math.max(1, Number(row?.retry_after_seconds ?? 1)),
  };
}

export function salesLoginRateLimitKeys(request: Request, email: string) {
  return {
    ip: digest(`ip:${requestIp(request)}`),
    account: digest(`account:${email.trim().toLowerCase()}`),
  };
}

export async function checkSalesLoginRateLimit(
  request: Request,
  email: string,
  action: RateLimitAction,
) {
  const keys = salesLoginRateLimitKeys(request, email);
  const [ipResult, accountResult] = await Promise.all([
    consume(keys.ip, action, SALES_LOGIN_IP_FAILURE_LIMIT),
    consume(keys.account, action, SALES_LOGIN_ACCOUNT_FAILURE_LIMIT),
  ]);
  return {
    allowed: ipResult.allowed && accountResult.allowed,
    retryAfterSeconds: Math.max(ipResult.retryAfterSeconds, accountResult.retryAfterSeconds),
  };
}
