/**
 * Next.js server start hook. Only the opt-in perf hook lives here (lib/perf/server-trace.ts): it does nothing unless
 * PERF_TRACE=1 or (outside production) SUPABASE_FAKE_RTT_MS is set.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.PERF_TRACE !== "1" && !process.env.SUPABASE_FAKE_RTT_MS) return;
  const { installSupabasePerfFetch } = await import("./lib/perf/server-trace");
  installSupabasePerfFetch();
}
