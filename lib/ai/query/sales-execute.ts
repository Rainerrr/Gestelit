import { activityInstants } from "./activity-calendar";
import type { SalesAnalyticsPlan } from "./plan";
import { describeRowTimestamps } from "./row-timestamps";
import { createServiceSupabase } from "@/lib/supabase/client";
import { sanitizeToolText } from "@/lib/ai/safety";
import { validateSalesAnalyticsPlan, validateSalesBusinessPlan } from "./plan";
import { runWithHebrewRetry } from "./he-retry";
export type SalesQueryResult = {
  rows: unknown[];
  freshness: string | null;
  scannedRows: number;
  sourceTruncated: boolean;
  outputTruncated: boolean;
  source: string;
  oldestRecordUpdate?: string | null;
  latestRecordUpdate?: string | null;
  timestampSemantics?: string;
};
// Only use approved BINA aliases for employee names. The RPC still enforces
// the authenticated viewer and scope after the filter has been resolved.
async function resolveSalesperson(plan: SalesAnalyticsPlan, signal?: AbortSignal) {
  type Filter = NonNullable<SalesAnalyticsPlan["filters"]>[number];
  const byName = (f: Filter) =>
    f.column === "salesperson" &&
    (f.op === "eq" || f.op === "contains") &&
    typeof f.value === "string" &&
    /[א-ת]/.test(f.value);
  if (!plan.filters?.some(byName)) return plan;
  const { data, error } = await createServiceSupabase()
    .from("sales_owner_aliases")
    .select("source_name,sales_users!inner(full_name)")
    .abortSignal(signal ? AbortSignal.any([signal, AbortSignal.timeout(5000)]) : AbortSignal.timeout(5000));
  if (error || !data) throw new Error("SALES_AI_QUERY_UNAVAILABLE");
  const aliases = data as unknown as { source_name: string; sales_users: { full_name: string } }[];
  const filters = plan.filters.map((f): Filter => {
    if (!byName(f)) return f;
    const input = String(f.value).trim().replace(/\s+/g, " ");
    const matches = new Set(
      aliases
        .filter(
          (a) =>
            a.source_name.trim() === input || (!input.includes(" ") && a.source_name.trim().split(/\s+/).includes(input)),
        )
        .map((a) => a.sales_users.full_name),
    );
    if (matches.size > 1) throw new Error("AI_QUERY_PLAN_INVALID");
    return matches.size ? { ...f, op: "eq", value: [...matches][0] } : f;
  });
  return { ...plan, filters };
}

export async function runSalesAnalyticsQuery(
  value: unknown,
  viewer: { id: string; scope: "personal" | "team" },
  signal?: AbortSignal,
): Promise<SalesQueryResult> {
  const plan = await resolveSalesperson(activityInstants(validateSalesAnalyticsPlan(value)), signal);
  // A customer name in a "contains" filter that matched nothing is retried Hebrew-tolerantly (he-retry.ts).
  const { result: data, retry } = await runWithHebrewRetry(plan, async (candidate) => {
    const query = createServiceSupabase().rpc("ai_query_sales_analytics", {
      plan: candidate,
      viewer_id: viewer.id,
      requested_scope: viewer.scope,
    });
    const { data, error } = await query.abortSignal(
      signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
    );
    if (error) {
      if (error.code === "57014") throw new Error("SALES_AI_QUERY_TIMEOUT");
      if (error.code === "42501" || error.message === "AI_QUERY_SCOPE_FORBIDDEN")
        throw new Error("SALES_AI_QUERY_FORBIDDEN");
      throw new Error("SALES_AI_QUERY_UNAVAILABLE");
    }
    if (!data || !Array.isArray(data.rows)) throw new Error("SALES_AI_QUERY_UNAVAILABLE");
    return data;
  });
  // This mart contains manually recorded activity, not a synchronized ERP feed.
  // Legacy RPC names refer to row updated_at values and are not sync evidence.
  const { freshness: oldest, latestSync: latest, ...result } = data;
  return sanitizeToolText({
    ...result,
    ...(retry ? { hebrewSearch: retry } : {}),
    freshness: null,
    oldestRecordUpdate: typeof oldest === "string" ? oldest : null,
    latestRecordUpdate: typeof latest === "string" ? latest : null,
    timestampSemantics: "record_update_times_only_not_sync_or_ingestion_cutoff",
  }) as SalesQueryResult;
}

export async function runSalesBusinessQuery(
  value: unknown,
  viewer: { id: string; scope: "personal" | "team" },
  signal?: AbortSignal,
): Promise<SalesQueryResult> {
  const plan = validateSalesBusinessPlan(value);
  // Customer-name "contains" filters (AI questions and the business search box) fall back to the Hebrew-tolerant
  // operator, then to the wrong-keyboard reading, only when nothing matched (he-retry.ts).
  const { result: data, retry } = await runWithHebrewRetry(plan, async (candidate) => {
    const { data, error } = await createServiceSupabase()
      .rpc("ai_query_sales_business", {
        plan: candidate,
        viewer_id: viewer.id,
        requested_scope: viewer.scope,
      })
      .abortSignal(signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000));
    if (error || !data || !Array.isArray(data.rows)) throw new Error("SALES_AI_QUERY_UNAVAILABLE");
    return data;
  });
  return sanitizeToolText({ ...describeRowTimestamps(data), ...(retry ? { hebrewSearch: retry } : {}) }) as SalesQueryResult;
}
