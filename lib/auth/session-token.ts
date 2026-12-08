import crypto from "node:crypto";
/** Lifetime of a freshly issued portal session token and cookie (12 h). */
export const SALES_SESSION_MAX_AGE = 60 * 60 * 12;
/**
 * Sliding session: GET /api/auth/session re-issues the token when less than
 * this much time remains, so an active person is never cut off mid-day.
 */
export const SALES_SESSION_RENEW_BELOW_SECONDS = 60 * 60 * 4;

export function shouldRenewSalesSession(
  exp: number,
  nowSeconds = Math.floor(Date.now() / 1000),
) {
  const remaining = exp - nowSeconds;
  return remaining > 0 && remaining < SALES_SESSION_RENEW_BELOW_SECONDS;
}
export type SalesSessionPayload = {
  v: 2;
  ver: number;
  sub: string;
  email: string;
  name: string;
  iat: number;
  exp: number;
  jti: string;
};

function getSigningSecret() {
  const dedicated =
    process.env.PORTAL_SESSION_SECRET ?? process.env.ADMIN_SESSION_SECRET;
  if (dedicated) return dedicated;
  // Domain-separated key derivation from an existing server-only, high-entropy
  // credential. Never sign sessions with the former shared human password.
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey || serviceKey.length < 32)
    throw new Error("PORTAL_SESSION_SECRET_MISSING");
  return crypto
    .createHmac("sha256", serviceKey)
    .update("gestelit:portal-session:v2")
    .digest("hex");
}

function base64UrlJson(value: unknown) {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

function signPayload(payload: string) {
  return crypto
    .createHmac("sha256", getSigningSecret())
    .update(payload)
    .digest("base64url");
}

function timingSafeEqualText(left: string, right: string) {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return (
    leftBuffer.length === rightBuffer.length &&
    crypto.timingSafeEqual(leftBuffer, rightBuffer)
  );
}

export function hashSalesPassword(
  password: string,
  salt = crypto.randomBytes(16).toString("base64url"),
) {
  const key = crypto.scryptSync(password, salt, 64).toString("base64url");
  return `scrypt$${salt}$${key}`;
}

export function verifySalesPassword(password: string, storedHash: string) {
  const [scheme, salt, key] = storedHash.split("$");
  if (scheme !== "scrypt" || !salt || !key) return false;
  const expected = hashSalesPassword(password, salt).split("$")[2];
  return timingSafeEqualText(expected, key);
}

export function createSalesSessionToken(
  user: {
    id: string;
    email: string;
    full_name: string;
    session_version?: number;
  },
  nowSeconds = Math.floor(Date.now() / 1000),
) {
  const payload = base64UrlJson({
    v: 2,
    ver: user.session_version ?? 0,
    sub: user.id,
    email: user.email,
    name: user.full_name,
    iat: nowSeconds,
    exp: nowSeconds + SALES_SESSION_MAX_AGE,
    jti: crypto.randomBytes(16).toString("base64url"),
  } satisfies SalesSessionPayload);
  return `${payload}.${signPayload(payload)}`;
}

export function verifySalesSessionToken(
  token: string | null | undefined,
): SalesSessionPayload | null {
  if (!token) return null;
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra) return null;

  const expected = signPayload(payload);
  if (!timingSafeEqualText(expected, signature)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    ) as Partial<SalesSessionPayload>;
    const now = Math.floor(Date.now() / 1000);
    if (
      parsed.v !== 2 ||
      !Number.isInteger(parsed.ver) ||
      typeof parsed.sub !== "string" ||
      typeof parsed.email !== "string" ||
      typeof parsed.name !== "string" ||
      typeof parsed.exp !== "number" ||
      parsed.exp <= now
    ) {
      return null;
    }
    return parsed as SalesSessionPayload;
  } catch {
    return null;
  }
}
