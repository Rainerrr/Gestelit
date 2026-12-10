import type { SupabaseClient } from "@supabase/supabase-js";

export type HealthBody = { commit: string; supabase: "ok" | "fail" };

/** The deployed commit from the build/runtime env, or "unknown". Never anything else. */
export function deployedCommit(env: Record<string, string | undefined>) {
  const raw = (env.RENDER_GIT_COMMIT || env.GIT_COMMIT_SHA || "").trim();
  return /^[0-9a-f]{7,40}$/i.test(raw) ? raw.toLowerCase() : "unknown";
}

export const SUPABASE_PING_TIMEOUT_MS = 3000;

/** A one-row read with a timeout. Reports only ok/fail, never data or errors. */
export async function pingSupabase(
  createClient: () => SupabaseClient,
  timeoutMs = SUPABASE_PING_TIMEOUT_MS,
): Promise<"ok" | "fail"> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const { error } = await createClient()
      .from("sales_users")
      .select("id")
      .limit(1)
      .abortSignal(controller.signal);
    return error ? "fail" : "ok";
  } catch {
    return "fail";
  } finally {
    clearTimeout(timer);
  }
}
