import { createClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { withWriteInvalidation } from "@/lib/server/write-invalidation";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

function assertEnv(value: string | undefined, key: string) {
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

export function createServiceSupabase(): SupabaseClient {
  const url = assertEnv(supabaseUrl, "NEXT_PUBLIC_SUPABASE_URL");
  const serviceKey = assertEnv(
    supabaseServiceKey,
    "SUPABASE_SERVICE_ROLE_KEY",
  );
  // Opt-in dev instrumentation (instrumentation.ts → lib/perf/server-trace.ts): counts round trips and can add a fake
  // Frankfurt→Mumbai delay. Absent unless PERF_TRACE / SUPABASE_FAKE_RTT_MS is set.
  const perfFetch = (globalThis as { __gestelitSupabaseFetch?: typeof fetch }).__gestelitSupabaseFetch;
  // Every write drops the cached app reads it can affect (lib/server/write-invalidation.ts).
  return createClient(url, serviceKey, {
    global: { fetch: withWriteInvalidation(perfFetch ?? ((input, init) => fetch(input, init))) },
    auth: {
      persistSession: false,
      // Each request creates a client. A service key has no user session to
      // refresh; leaving this on retains one timer/client per request forever.
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

