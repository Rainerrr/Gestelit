import { createServiceSupabase } from "@/lib/supabase/client";

/**
 * Retention for the BINA sync log tables (disk IO, Dec 2026). Every sync POST writes a bina_sync_runs row, a
 * bina_sync_table_runs row and a bina_sync_log row (~300 an hour), and nothing ever deleted them. The database
 * function keeps 30 days and always keeps each source table's latest run, which the freshness chip and the sync
 * screen read (mart_bina_metric_trust), so freshness never changes. Bounded per call; the cron repeats it.
 */
export async function pruneBinaSyncHistory(): Promise<void> {
  const { error } = await createServiceSupabase().rpc("prune_bina_sync_history", { p_keep_days: 30, p_max_rows: 50000 });
  if (error) {
    console.error("[pruneBinaSyncHistory] Error:", error.message);
    throw new Error("PRUNE_BINA_SYNC_HISTORY_FAILED");
  }
}
