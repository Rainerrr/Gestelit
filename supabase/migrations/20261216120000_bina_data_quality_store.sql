-- BINA sync screen: the finance part of mart_bina_data_quality computed once per sync, not on every read (perf, Dec 2026).
--
-- GET /api/admin/bina/sync-status reads mart_bina_data_quality. Its three finance rows (date quality, bad
-- encoding, missing currency) aggregated mart_bina_finance_transactions three times: a UNION of the customer-
-- invoice, supplier-invoice and debt projections, every read. In production each cache miss took 8-9 s.
-- Those rows depend only on BINA data (no now(): date_quality, party_name, currency, kind and synced_at are
-- plain projections of the synced rows), so they change only when a sync lands.
--
-- Now bina_data_quality_finance holds them, recomputed by refresh_bina_data_quality() in one pass (the app calls it
-- when a sync burst ends and at server start; the migration fills it). The view keeps its name, columns, types and
-- rows: the time-dependent sync-freshness rows stay live, the finance rows come from the table. Between a sync
-- that changes finance rows and the next refresh the finance counts are those of the previous sync.
-- Idempotent: every step can run again.
BEGIN; SET LOCAL lock_timeout = '5s'; SET LOCAL work_mem = '64MB';

CREATE TABLE IF NOT EXISTS public.bina_data_quality_finance (
  domain text,
  source_name text,
  issue_type text,
  issue_label_he text,
  affected_count bigint,
  latest_synced_at timestamptz,
  severity text
);
ALTER TABLE public.bina_data_quality_finance ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bina_data_quality_finance FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.bina_data_quality_finance TO service_role;
COMMENT ON TABLE public.bina_data_quality_finance IS
  'Finance rows of mart_bina_data_quality (aggregates over mart_bina_finance_transactions). Rewritten by refresh_bina_data_quality(), which /api/bina/sync calls when a sync burst ends.';

CREATE OR REPLACE FUNCTION public.refresh_bina_data_quality()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' SET statement_timeout TO '120s' SET work_mem TO '32MB' AS $$
DECLARE started timestamptz := clock_timestamp(); written integer;
BEGIN
  -- One refresh at a time (a second caller waits, then recomputes from the newer data).
  PERFORM pg_advisory_xact_lock(hashtextextended('refresh_bina_data_quality', 0));
  DELETE FROM public.bina_data_quality_finance WHERE true; -- (WHERE: PostgREST sessions load safeupdate)
  WITH t AS MATERIALIZED (
    SELECT f.date_quality, f.party_name, f.currency, f.kind, f.synced_at FROM public.mart_bina_finance_transactions f
  )
  INSERT INTO public.bina_data_quality_finance
  SELECT 'finance'::text AS domain,
    'mart_bina_finance_transactions'::text AS source_name,
    t.date_quality AS issue_type,
    CASE t.date_quality
      WHEN 'suspicious'::text THEN 'תאריכים חשודים הוצאו מחישובי גיל חוב'::text
      WHEN 'missing'::text THEN 'חסרים תאריכים למסמכים כספיים'::text
      ELSE 'איכות תאריך תקינה'::text
    END AS issue_label_he,
    count(*) AS affected_count,
    max(t.synced_at) AS latest_synced_at,
    CASE t.date_quality
      WHEN 'suspicious'::text THEN 'high'::text
      WHEN 'missing'::text THEN 'medium'::text
      ELSE 'low'::text
    END AS severity
  FROM t
  WHERE t.date_quality <> 'valid'::text
  GROUP BY t.date_quality
  UNION ALL
  SELECT 'finance'::text, 'mart_bina_finance_transactions'::text, 'bad_encoding'::text,
    'שמות לקוח/ספק מוצגים עם סימני שאלה ודורשים סנכרון UTF-8 נקי'::text,
    count(*), max(t.synced_at), 'medium'::text
  FROM t
  WHERE t.party_name ~~ '%???%'::text
  HAVING count(*) > 0
  UNION ALL
  SELECT 'finance'::text, 'mart_bina_finance_transactions'::text, 'missing_currency'::text,
    'מטבע חסר במסמכים כספיים ולכן מוצג כ-ILS רק אם זו הנחת ברירת מחדל'::text,
    count(*), max(t.synced_at), 'medium'::text
  FROM t
  WHERE t.currency IS NULL AND t.kind <> 'customer_invoice'::text
  HAVING count(*) > 0;
  GET DIAGNOSTICS written = ROW_COUNT;
  RETURN jsonb_build_object('rows', written, 'refreshedAt', clock_timestamp(),
    'durationMs', round(extract(epoch FROM clock_timestamp() - started) * 1000));
END $$;
REVOKE ALL ON FUNCTION public.refresh_bina_data_quality() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_bina_data_quality() TO service_role;

SELECT public.refresh_bina_data_quality();

-- Same name, columns, types and rows.
CREATE OR REPLACE VIEW public.mart_bina_data_quality WITH (security_invoker = true) AS
SELECT 'sync'::text AS domain,
  h.source_table AS source_name,
  h.freshness_status AS issue_type,
  CASE h.freshness_status
    WHEN 'empty'::text THEN 'טבלת BINA ריקה או לא סונכרנה'::text
    WHEN 'stale'::text THEN 'טבלת BINA מיושנת'::text
    ELSE 'טבלת BINA תקינה'::text
  END AS issue_label_he,
  h.row_count AS affected_count,
  h.last_row_synced_at AS latest_synced_at,
  CASE h.freshness_status
    WHEN 'empty'::text THEN 'high'::text
    WHEN 'stale'::text THEN 'medium'::text
    ELSE 'low'::text
  END AS severity
FROM public.mart_bina_sync_health h
WHERE h.freshness_status <> 'ok'::text
UNION ALL
SELECT q.domain, q.source_name, q.issue_type, q.issue_label_he, q.affected_count, q.latest_synced_at, q.severity
FROM public.bina_data_quality_finance q;

REVOKE ALL ON public.mart_bina_data_quality FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.mart_bina_data_quality TO service_role;
COMMIT;
NOTIFY pgrst, 'reload schema';
