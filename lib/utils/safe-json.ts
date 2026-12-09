/**
 * Parse a response body without trusting it to be JSON. Office proxies,
 * captive portals and Render error pages answer with HTML; `response.json()`
 * then throws a SyntaxError that used to surface as a generic error.
 */
export function parseJsonSafely(text: string | null | undefined): unknown {
  if (typeof text !== "string") return null;
  const trimmed = text.trim();
  if (!trimmed || (trimmed[0] !== "{" && trimmed[0] !== "[")) return null;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return null;
  }
}

export type SafeJsonResponse = {
  status: number;
  ok: boolean;
  /** The parsed body when it is a JSON object, otherwise null. */
  data: Record<string, unknown> | null;
  /** True when the body was not a JSON object (HTML, empty, truncated). */
  nonJson: boolean;
  /** Seconds from the Retry-After header, when present and numeric. */
  retryAfterSeconds: number | null;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

export function parseRetryAfterSeconds(value: string | null | undefined) {
  if (!value) return null;
  const seconds = Number(value.trim());
  return Number.isFinite(seconds) && seconds >= 0 ? Math.ceil(seconds) : null;
}

export async function readJsonResponse(
  response: Response,
): Promise<SafeJsonResponse> {
  let text = "";
  try {
    text = await response.text();
  } catch {
    text = "";
  }
  const parsed = parseJsonSafely(text);
  const data = isRecord(parsed) ? parsed : null;
  return {
    status: response.status,
    ok: response.ok,
    data,
    nonJson: data === null,
    retryAfterSeconds: parseRetryAfterSeconds(
      response.headers.get("Retry-After"),
    ),
  };
}
