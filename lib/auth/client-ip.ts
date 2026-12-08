/**
 * Client IP for rate limits. The leftmost X-Forwarded-For entry is whatever the caller
 * sent (proxies append to an existing header), so it must never key a limit.
 * Order: CF-Connecting-IP, which Cloudflare (in front of Render) always overwrites;
 * then the rightmost X-Forwarded-For entry, which the nearest proxy appended;
 * then X-Real-IP. Not verified against the live proxy chain (production is off-limits).
 */
export const clientIpFromHeaders = (headers: Headers): string => {
  const cloudflare = headers.get("cf-connecting-ip")?.trim();
  if (cloudflare) return cloudflare;
  const forwarded = headers
    .get("x-forwarded-for")
    ?.split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (forwarded?.length) return forwarded[forwarded.length - 1];
  return headers.get("x-real-ip")?.trim() || "unknown";
};

export const clientIp = (request: Request) => clientIpFromHeaders(request.headers);
