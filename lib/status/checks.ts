export type CheckState = "pending" | "ok" | "fail";

export const STATUS_CHECK_TIMEOUT_MS = 8000;

/** wss URL of the Supabase realtime socket for a project URL, or null. */
export function realtimeWebsocketUrl(
  supabaseUrl: string | undefined,
  anonKey: string | undefined,
) {
  if (!supabaseUrl || !anonKey) return null;
  try {
    const url = new URL(supabaseUrl);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.pathname = "/realtime/v1/websocket";
    url.search = new URLSearchParams({ apikey: anonKey, vsn: "1.0.0" }).toString();
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

/** The health check passes only on a 200 JSON body with a commit field. */
export function isHealthyApiResponse(status: number, body: unknown) {
  return (
    status === 200 &&
    !!body &&
    typeof body === "object" &&
    typeof (body as { commit?: unknown }).commit === "string"
  );
}

export function shortCommit(commit: string | null | undefined) {
  if (!commit || commit === "unknown") return null;
  return commit.slice(0, 7);
}
