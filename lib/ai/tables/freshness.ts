import { createServiceSupabase } from "@/lib/supabase/client";

/**
 * "עדכניות BINA" for the פרטים sheet of every AI file (§3.7): the rows' own sync time when the tool gave one,
 * else the newest BINA table sync (mart_bina_metric_trust, the sync screen's source), else the newest sync run.
 * Never throws: a file without the line is better than no file.
 */
export async function latestBinaSync(): Promise<string | null> {
  try {
    const db = createServiceSupabase();
    const trust = await db.from("mart_bina_metric_trust").select("last_table_sync_at").order("last_table_sync_at", { ascending: false, nullsFirst: false }).limit(1);
    const fromTrust = (trust.data?.[0] as { last_table_sync_at?: unknown } | undefined)?.last_table_sync_at;
    if (!trust.error && typeof fromTrust === "string") return fromTrust;
    const log = await db.from("bina_sync_log").select("created_at").order("created_at", { ascending: false }).limit(1);
    const fromLog = (log.data?.[0] as { created_at?: unknown } | undefined)?.created_at;
    return !log.error && typeof fromLog === "string" ? fromLog : null;
  } catch {
    return null;
  }
}
