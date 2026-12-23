import { invalidateTags } from "./ttl-cache";

/**
 * Every app write drops the caches it can affect, centrally (perf, Dec 2026).
 *
 * All server data access goes through createServiceSupabase (lib/supabase/client.ts), whose fetch is wrapped here.
 * When a request writes (POST/PATCH/PUT/DELETE on a table, or an RPC that is not a known read), the cached app
 * reads tagged APP_DATA_TAG are dropped as soon as the write returns, in this process. So a rep who logs an
 * activity, edits a quote or reassigns a customer sees it on the very next read, and nobody else gets the old list
 * either: no route has to remember which cache to clear.
 *
 * Writes that cannot change those reads and happen all day are ignored, so they do not empty the caches every few
 * seconds: the production floor (heartbeats, status events, quantities, sessions), the BINA sync (its own stale-and-
 * reload path in lib/server/warmup.ts), clock-ins and logs. Data the cached reads take from those sources (floor
 * state in the sales job list) is bounded by the cache's TTL instead.
 */
export const APP_DATA_TAG = "appdata";

/** Read-only RPCs (no write ever happens inside them). */
const READ_RPC = /^(get_|search_|rpc_bina_|labor_|ai_query_)/;

/** Writes that never feed an APP_DATA_TAG read. */
const IGNORED_WRITE = new Set([
  "sessions", "status_events", "wip_balances", "job_item_progress", "reports",
  "create_status_event_atomic", "end_production_status_atomic_v2", "create_session_atomic",
  "bind_job_item_atomic", "unbind_job_item_atomic", "record_worker_clock_in", "correct_app_clock_in", "worker_attendance",
  "sync_bina_changed_rows", "refresh_procurement_invoice_lines", "refresh_bina_data_quality", "prune_bina_sync_history",
  "bina_sync_runs", "bina_sync_table_runs", "bina_sync_log",
  "cleanup_old_notifications", "check_due_jobs_and_notify", "check_maintenance_due_and_notify", "notifications",
  "portal_briefings", "portal_push_devices", "portal_deliveries", "claim_portal_deliveries",
  "portal_access_audit", "consume_sales_login_rate_limit", "sales_login_rate_limits",
]);
const IGNORED_PREFIX = /^(ai_|whatsapp_message)/;

/** The table or RPC a PostgREST request targets, and whether it writes. Exported for tests. */
export function classifySupabaseRequest(url: string, method: string): { target: string | null; writes: boolean } {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return { target: null, writes: false };
  }
  const match = /\/rest\/v1\/(rpc\/)?([^/?]+)/.exec(path);
  if (!match) return { target: null, writes: false };
  const target = decodeURIComponent(match[2]);
  const verb = method.toUpperCase();
  if (verb === "GET" || verb === "HEAD") return { target, writes: false };
  if (match[1]) return { target, writes: !READ_RPC.test(target) };
  return { target, writes: true };
}

export function invalidatesAppData(url: string, method: string) {
  const { target, writes } = classifySupabaseRequest(url, method);
  if (!writes || !target) return false;
  return !IGNORED_WRITE.has(target) && !IGNORED_PREFIX.test(target);
}

/** Wraps a fetch so app writes drop the APP_DATA_TAG caches once they return (success or not). */
export function withWriteInvalidation(base: typeof fetch): typeof fetch {
  return async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    if (!invalidatesAppData(url, method)) return base(input, init);
    try {
      return await base(input, init);
    } finally {
      invalidateTags([APP_DATA_TAG]);
    }
  };
}
