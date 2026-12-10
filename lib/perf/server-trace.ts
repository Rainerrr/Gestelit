/**
 * Opt-in dev instrumentation for Supabase round trips (installed by instrumentation.ts, never imported by app code).
 *
 * PERF_TRACE=1                 one JSONL line per Supabase call (request id, path, start/end ms) to PERF_TRACE_FILE
 *                              (default .next/perf-trace.jsonl); scripts/perf/summarize-trace.mjs turns it into a table.
 * SUPABASE_FAKE_RTT_MS=180     dev only: sleeps that long before every Supabase call, to feel the Frankfurt→Mumbai
 *                              distance on the local stack. Ignored when NODE_ENV is "production".
 *
 * The request a call belongs to comes from Next's own per-request store (work-unit async storage), so nothing in
 * the route handlers changes.
 */
import { appendFileSync } from "node:fs";
import path from "node:path";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";

type Hook = typeof fetch;

const requestIds = new WeakMap<object, number>();
let nextRequestId = 1;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function currentRequest(): { id: number; path: string } {
  const store = workUnitAsyncStorage.getStore() as { type?: string; url?: { pathname: string; search: string } } | undefined;
  if (!store || store.type !== "request" || !store.url) return { id: 0, path: "(no request)" };
  let id = requestIds.get(store);
  if (!id) {
    id = nextRequestId++;
    requestIds.set(store, id);
  }
  return { id, path: `${store.url.pathname}${store.url.search}` };
}

function describe(input: Parameters<Hook>[0], method: string) {
  try {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    // "/rest/v1/sales_users" → "GET sales_users", "/rest/v1/rpc/x" → "POST rpc/x"
    return `${method} ${url.pathname.replace(/^\/rest\/v1\//, "")}`;
  } catch {
    return method;
  }
}

export function installSupabasePerfFetch() {
  const trace = process.env.PERF_TRACE === "1";
  const fakeRtt = process.env.NODE_ENV === "production" ? 0 : Number(process.env.SUPABASE_FAKE_RTT_MS ?? 0) || 0;
  if (!trace && !fakeRtt) return;
  const file = process.env.PERF_TRACE_FILE || path.join(process.cwd(), ".next", "perf-trace.jsonl");
  const hook: Hook = async (input, init) => {
    const request = currentRequest();
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const start = performance.now();
    if (fakeRtt) await sleep(fakeRtt);
    try {
      return await fetch(input, init);
    } finally {
      if (trace) {
        const end = performance.now();
        try {
          appendFileSync(file, `${JSON.stringify({ req: request.id, path: request.path, call: describe(input, method), start: Math.round(start * 10) / 10, end: Math.round(end * 10) / 10, at: Date.now() })}\n`);
        } catch {
          // Tracing must never break a request.
        }
      }
    }
  };
  (globalThis as { __gestelitSupabaseFetch?: Hook }).__gestelitSupabaseFetch = hook;
  console.log(`[perf] Supabase fetch hook on (trace=${trace ? file : "off"}, fake RTT=${fakeRtt} ms)`);
}
