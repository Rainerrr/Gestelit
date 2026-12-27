/**
 * Next.js server start hook.
 * - Cache warm-up (lib/server/warmup.ts): the hot BINA reads are loaded one after another a few seconds after start,
 *   so a deploy does not send every first reader to the database at once. CACHE_WARMUP=0 turns it off.
 * - The opt-in perf hook (lib/perf/server-trace.ts): does nothing unless PERF_TRACE=1 or (outside production)
 *   SUPABASE_FAKE_RTT_MS is set.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.PERF_TRACE === "1" || process.env.SUPABASE_FAKE_RTT_MS) {
    const { installSupabasePerfFetch } = await import("./lib/perf/server-trace");
    installSupabasePerfFetch();
  }
  const { scheduleBootWarmup } = await import("./lib/server/warmup");
  scheduleBootWarmup();
  if (process.env.BINA_CUSTOMERS_TOKEN && process.env.NODE_ENV === "production"
    && process.env.NEXT_PHASE !== "phase-production-build") {
    const { startCustomerSync } = await import("./lib/server/bina-customer-sync.mjs");
    startCustomerSync();
    if (process.env.CACHE_WARMUP !== "0") setTimeout(() => {
      void import("./lib/data/bina-quote-library").then(m=>m.warmQuotes()).catch(()=>console.warn("QUOTE_WARMUP_FAILED"));
    }, 20000).unref();
  }
}
