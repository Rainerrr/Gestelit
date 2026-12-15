-- BINA sync health: per-table row counts and newest synced_at stored once per sync, not counted on every read
-- (perf, Dec 2026; found on production right after 20261216120000).
--
-- mart_bina_sync_health ran COUNT(*) and MAX(synced_at) over all 24 BINA landing tables on every read. In production
-- that is ~7 s (each table ~60k index entries; the hourly sync rewrites rows, so the scans go to the heap / disk),
-- and mart_bina_data_quality reads it, so the sync screen kept its 7 s cost after 20261216120000 moved the finance
-- rows into a table.
--
-- Counts and the newest synced_at change only when a sync lands. They now live in bina_sync_table_stats, rewritten
-- by refresh_bina_sync_table_stats(); refresh_bina_data_quality() (called by the app when a sync burst settles and
-- at server start, and by this migration) runs it first. The view keeps its name, columns, types and row order;
-- age_seconds and freshness_status stay computed live from now(). Between a sync and the next refresh the counts
-- are those of the previous refresh (same window as the finance rows).
-- Idempotent: every step can run again.
BEGIN; SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.bina_sync_table_stats (
  source_table text PRIMARY KEY,
  storage_table text NOT NULL,
  sort_order integer NOT NULL,
  row_count bigint NOT NULL,
  last_row_synced_at timestamptz,
  refreshed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.bina_sync_table_stats ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bina_sync_table_stats FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.bina_sync_table_stats TO service_role;
COMMENT ON TABLE public.bina_sync_table_stats IS
  'Row count and newest synced_at per BINA landing table, for mart_bina_sync_health. Rewritten by refresh_bina_sync_table_stats() (via refresh_bina_data_quality() after each sync burst).';

CREATE OR REPLACE FUNCTION public.refresh_bina_sync_table_stats()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' SET statement_timeout TO '120s' AS $$
DECLARE written integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('refresh_bina_sync_table_stats', 0));
  INSERT INTO public.bina_sync_table_stats AS s (source_table, storage_table, sort_order, row_count, last_row_synced_at, refreshed_at)
  SELECT t.source_table, t.storage_table, t.sort_order, t.row_count, t.last_row_synced_at, clock_timestamp()
  FROM (
              SELECT 1 AS sort_order, 'DFHazmRashi'::text AS source_table, 'bina_dfhazmrashi'::text AS storage_table, COUNT(*)::bigint AS row_count, MAX(synced_at) AS last_row_synced_at FROM public.bina_dfhazmrashi
    UNION ALL SELECT 2, 'DFHazmMontage','bina_dfhazmmontage',COUNT(*)::bigint,MAX(synced_at) FROM public.bina_dfhazmmontage
    UNION ALL SELECT 3, 'DFHazmNigrar','bina_dfhazmnigrar',COUNT(*)::bigint,MAX(synced_at) FROM public.bina_dfhazmnigrar
    UNION ALL SELECT 4, 'DFHazmGimur','bina_dfhazmgimur',COUNT(*)::bigint,MAX(synced_at) FROM public.bina_dfhazmgimur
    UNION ALL SELECT 5, 'DFHazmGrafika','bina_dfhazmgrafika',COUNT(*)::bigint,MAX(synced_at) FROM public.bina_dfhazmgrafika
    UNION ALL SELECT 6, 'DFHazmKirkia','bina_dfhazmkirkia',COUNT(*)::bigint,MAX(synced_at) FROM public.bina_dfhazmkirkia
    UNION ALL SELECT 7, 'DFHazmKedam','bina_dfhazmkedam',COUNT(*)::bigint,MAX(synced_at) FROM public.bina_dfhazmkedam
    UNION ALL SELECT 8, 'DFHazmGlyonot','bina_dfhazmglyonot',COUNT(*)::bigint,MAX(synced_at) FROM public.bina_dfhazmglyonot
    UNION ALL SELECT 9, 'DFMlay','bina_dfmlay',COUNT(*)::bigint,MAX(synced_at) FROM public.bina_dfmlay
    UNION ALL SELECT 10, 'TnuotMlay','bina_tnuotmlay',COUNT(*)::bigint,MAX(synced_at) FROM public.bina_tnuotmlay
    UNION ALL SELECT 11, 'Mismahim','bina_mismahim',COUNT(*)::bigint,MAX(synced_at) FROM public.bina_mismahim
    UNION ALL SELECT 12, 'HeshSapakRashi','bina_heshsapakrashi',COUNT(*)::bigint,MAX(synced_at) FROM public.bina_heshsapakrashi
    UNION ALL SELECT 13, 'HeshSapakNigrar','bina_heshsapaknigrar',COUNT(*)::bigint,MAX(synced_at) FROM public.bina_heshsapaknigrar
    UNION ALL SELECT 14, 'TMSapakNigrar','bina_tmsapaknigrar',COUNT(*)::bigint,MAX(synced_at) FROM public.bina_tmsapaknigrar
    UNION ALL SELECT 15, 'BakashaNigrar','bina_bakashanigrar',COUNT(*)::bigint,MAX(synced_at) FROM public.bina_bakashanigrar
    UNION ALL SELECT 16, 'Hovot','bina_hovot',COUNT(*)::bigint,MAX(synced_at) FROM public.bina_hovot
    UNION ALL SELECT 17, 'DFShelita','bina_dfshelita',COUNT(*)::bigint,MAX(synced_at) FROM public.bina_dfshelita
    UNION ALL SELECT 18, 'HeshbonitRashi','bina_heshbonitrashi',COUNT(*)::bigint,MAX(synced_at) FROM public.bina_heshbonitrashi
    UNION ALL SELECT 19, 'HeshbonitNigrar','bina_heshbonitnigrar',COUNT(*)::bigint,MAX(synced_at) FROM public.bina_heshbonitnigrar
    UNION ALL SELECT 20, 'MishloahRashi','bina_mishloahrashi',COUNT(*)::bigint,MAX(synced_at) FROM public.bina_mishloahrashi
    UNION ALL SELECT 21, 'MishloahNigrar','bina_mishloahnigrar',COUNT(*)::bigint,MAX(synced_at) FROM public.bina_mishloahnigrar
    UNION ALL SELECT 22, 'TovinRashi','bina_tovinrashi',COUNT(*)::bigint,MAX(synced_at) FROM public.bina_tovinrashi
    UNION ALL SELECT 23, 'TovinNigrar','bina_tovinnigrar',COUNT(*)::bigint,MAX(synced_at) FROM public.bina_tovinnigrar
    UNION ALL SELECT 24, 'SqlLogins','bina_sqllogins',COUNT(*)::bigint,MAX(synced_at) FROM public.bina_sqllogins
  ) t
  ON CONFLICT (source_table) DO UPDATE SET storage_table = EXCLUDED.storage_table, sort_order = EXCLUDED.sort_order,
    row_count = EXCLUDED.row_count, last_row_synced_at = EXCLUDED.last_row_synced_at, refreshed_at = EXCLUDED.refreshed_at;
  GET DIAGNOSTICS written = ROW_COUNT;
  RETURN written;
END $$;
REVOKE ALL ON FUNCTION public.refresh_bina_sync_table_stats() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_bina_sync_table_stats() TO service_role;

SELECT public.refresh_bina_sync_table_stats();

-- Same name, columns, types and row order; age and freshness stay live.
CREATE OR REPLACE VIEW public.mart_bina_sync_health WITH (security_invoker = true) AS
SELECT
  s.source_table,
  s.storage_table,
  s.row_count,
  s.last_row_synced_at,
  EXTRACT(EPOCH FROM (now() - s.last_row_synced_at))::integer AS age_seconds,
  CASE
    WHEN s.last_row_synced_at IS NULL THEN 'empty'
    WHEN s.last_row_synced_at < now() - interval '6 hours' THEN 'stale'
    ELSE 'ok'
  END AS freshness_status
FROM public.bina_sync_table_stats s
ORDER BY s.sort_order;
REVOKE ALL ON public.mart_bina_sync_health FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.mart_bina_sync_health TO service_role;

-- refresh_bina_data_quality() now refreshes the table stats first (the app already calls it after every sync burst
-- and at boot). Its result gains "tables".
DO $wrap$
DECLARE src text;
BEGIN
  SELECT pg_get_functiondef('public.refresh_bina_data_quality()'::regprocedure) INTO src;
  IF position('refresh_bina_sync_table_stats' IN src) = 0 THEN
    src := replace(src,
      'PERFORM pg_advisory_xact_lock(hashtextextended(''refresh_bina_data_quality'', 0));',
      'PERFORM pg_advisory_xact_lock(hashtextextended(''refresh_bina_data_quality'', 0));' || chr(10) ||
      '  tables_written := public.refresh_bina_sync_table_stats();');
    src := replace(src, 'DECLARE started timestamptz := clock_timestamp(); written integer;',
                        'DECLARE started timestamptz := clock_timestamp(); written integer; tables_written integer;');
    src := replace(src, 'RETURN jsonb_build_object(''rows'', written,',
                        'RETURN jsonb_build_object(''rows'', written, ''tables'', tables_written,');
    IF position('tables_written := public.refresh_bina_sync_table_stats()' IN src) = 0
       OR position('''tables'', tables_written' IN src) = 0 THEN
      RAISE EXCEPTION 'refresh_bina_data_quality body not as expected; not changed';
    END IF;
    EXECUTE src;
  END IF;
END $wrap$;
REVOKE ALL ON FUNCTION public.refresh_bina_data_quality() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_bina_data_quality() TO service_role;
COMMIT;
NOTIFY pgrst, 'reload schema';
