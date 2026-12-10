-- Disk IO budget (Supabase warning, Dec 2026). Same rows, numbers and JSON shapes; far fewer blocks read,
-- written and spilled. Measured on a local copy of the production schema with production-like volumes
-- (2.3 GB: 30k work orders, 50-66k rows per big BINA table, 50k supplier-invoice lines, 320k sync runs):
--
--  1. Sync freshness (chip, nav badges, sync screen, both BINA dashboards). mart_bina_latest_table_runs was a
--     DISTINCT ON over every bina_sync_table_runs row ever written: one row per sync POST, ~300 an hour, so
--     each freshness read walked the whole table (265k buffers; rpc_bina_dashboard_summary_v2 reads it 4 times,
--     1.06M buffers). Now a skip scan: one index probe per source table (same rows, same columns).
--  2. Sync history retention: prune_bina_sync_history() keeps 30 days of bina_sync_runs / _table_runs /
--     bina_sync_log (always keeping each source table's latest run, which the freshness view reads). Called by
--     the admin-notifications cron. bina_sync_log gets the created_at index its readers sort by.
--  3. Procurement invoice lines: the materialized view was rebuilt in full after every sync POST that changed
--     a supplier-invoice row (REFRESH CONCURRENTLY: 170k buffers + 28k temp blocks per call; 19.6 s each in
--     production). It is now a plain table with the same name, columns and indexes, kept up to date
--     incrementally: statement triggers on bina_heshsapakrashi / bina_heshsapaknigrar queue the changed lines
--     and invoice keys, and refresh_procurement_invoice_lines() (same name, same JSON keys) re-joins only those
--     lines. rebuild_procurement_invoice_lines() recomputes everything (manual repair; reports 0 changes when the
--     incremental path is exact).
--  4. get_procurement_data_check read the live JSONB join (mart_procurement_invoice_lines); it now reads the
--     stored lines, which hold exactly that view's rows plus the two search columns built from the same text.
--  5. Function-local work_mem (32MB) on the heavy RPCs, so their sorts, hashes and materialized CTEs stay in
--     memory without raising the instance's 2MB default.
--  6. mart_sales_client_activity_scoped: the invoice-revenue join used an OR condition, which forced a nested
--     loop of every client against every invoice (78M comparisons, 3.4 GB of temp reads per call). Same match
--     rule, written as one equality key.
--  7. Work-order list (mart_bina_work_order_status ordered by received_at, work_order_id, bina_id): an index in
--     that order lets the page stop after 50 rows instead of counting production rows for every order.
--  8. Write amplification: the whole-document GIN index on every BINA landing table (bina_*_data_gin) is used
--     by no view, function or app query, yet every changed BINA row adds ~120 GIN entries and every vacuum scans
--     them. Dropped, with four exact duplicate indexes.
--  9. The leftover diagnostic table bina_dashboard_explain (created by hand, never by a migration) is dropped.
-- Idempotent: every step can run again.
BEGIN; SET LOCAL lock_timeout = '5s'; SET LOCAL work_mem = '64MB';

-------------------------------------------------------------------------------------------------------------
-- 1. Latest table run per source table: skip scan over idx_bina_sync_table_runs_source (source_table, created_at DESC).
-------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.mart_bina_latest_table_runs AS
WITH RECURSIVE source_tables AS (
  (SELECT r.source_table FROM public.bina_sync_table_runs r ORDER BY r.source_table LIMIT 1)
  UNION ALL
  SELECT (SELECT r.source_table FROM public.bina_sync_table_runs r
          WHERE r.source_table > t.source_table ORDER BY r.source_table LIMIT 1)
  FROM source_tables t
  WHERE t.source_table IS NOT NULL
)
SELECT latest.source_table,
  latest.storage_table,
  latest.status,
  latest.sent_count,
  latest.upserted_count,
  latest.failed_count,
  latest.source_min_key,
  latest.source_max_key,
  latest.source_min_date,
  latest.source_max_date,
  latest.error,
  latest.metadata,
  latest.created_at AS last_table_sync_at,
  latest.run_id
FROM source_tables t
CROSS JOIN LATERAL (
  SELECT r.* FROM public.bina_sync_table_runs r
  WHERE r.source_table = t.source_table
  ORDER BY r.created_at DESC
  LIMIT 1
) latest
WHERE t.source_table IS NOT NULL;

-------------------------------------------------------------------------------------------------------------
-- 2. Sync history retention.
-------------------------------------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_bina_sync_log_created_at ON public.bina_sync_log (created_at DESC);

CREATE OR REPLACE FUNCTION public.prune_bina_sync_history(p_keep_days integer DEFAULT 30, p_max_rows integer DEFAULT 50000)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' SET statement_timeout TO '120s' AS $$
DECLARE
  cutoff timestamptz := now() - make_interval(days => GREATEST(COALESCE(p_keep_days, 30), 7));
  batch integer := LEAST(GREATEST(COALESCE(p_max_rows, 50000), 1), 200000);
  runs integer; logs integer;
BEGIN
  -- Runs (their table runs go with them: ON DELETE CASCADE). Each source table's latest run always stays,
  -- so a table that has not synced for a month still reads "stale", never "empty".
  WITH keep AS (
    SELECT run_id FROM public.mart_bina_latest_table_runs WHERE run_id IS NOT NULL
  ), victims AS (
    SELECT r.id FROM public.bina_sync_runs r
    WHERE r.received_at < cutoff AND NOT EXISTS (SELECT 1 FROM keep k WHERE k.run_id = r.id)
    ORDER BY r.received_at
    LIMIT batch
  )
  DELETE FROM public.bina_sync_runs r USING victims v WHERE r.id = v.id;
  GET DIAGNOSTICS runs = ROW_COUNT;

  WITH victims AS (
    SELECT l.id FROM public.bina_sync_log l WHERE l.created_at < cutoff ORDER BY l.created_at LIMIT batch
  )
  DELETE FROM public.bina_sync_log l USING victims v WHERE l.id = v.id;
  GET DIAGNOSTICS logs = ROW_COUNT;

  RETURN jsonb_build_object('cutoff', cutoff, 'runsDeleted', runs, 'logsDeleted', logs,
    'more', runs = batch OR logs = batch);
END $$;
COMMENT ON FUNCTION public.prune_bina_sync_history(integer, integer) IS
  'Deletes BINA sync history (bina_sync_runs + cascaded bina_sync_table_runs, bina_sync_log) older than p_keep_days (min 7), at most p_max_rows of each per call; keeps every source table''s latest run. Called by /api/cron/admin-notifications.';

-------------------------------------------------------------------------------------------------------------
-- 3. Procurement invoice lines: materialized view -> incrementally maintained table (same name and columns).
-------------------------------------------------------------------------------------------------------------
-- Hold BINA writes to the two source tables until COMMIT, so no change can land between building the stored
-- lines below and installing the triggers that queue later changes (reads are not blocked).
LOCK TABLE public.bina_heshsapakrashi, public.bina_heshsapaknigrar IN SHARE ROW EXCLUSIVE MODE;

-- Changed lines / invoice keys waiting to be re-joined. Raw BINA text keys (the view joins on the text).
CREATE TABLE IF NOT EXISTS public.procurement_invoice_lines_queue (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  line_bina_id text,
  invoice_no text,
  work_year text,
  supplier_code text,
  queued_at timestamptz NOT NULL DEFAULT now(),
  CHECK (line_bina_id IS NOT NULL OR (invoice_no IS NOT NULL AND work_year IS NOT NULL AND supplier_code IS NOT NULL))
);
ALTER TABLE public.procurement_invoice_lines_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.procurement_invoice_lines_queue FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.procurement_invoice_lines_queue IS
  'Supplier-invoice lines (bina_heshsapaknigrar.bina_id) and invoice keys (MisparHeshSapak, ShnatAvoda, KodSapak of bina_heshsapakrashi) changed since the last refresh_procurement_invoice_lines(). Filled by statement triggers.';

-- One statement of the stored-line rows for the given lines (NULL = every line), shared by the incremental
-- refresh and the full rebuild. Upserts only rows whose values differ and deletes lines that no longer join.
CREATE OR REPLACE FUNCTION public.apply_procurement_invoice_lines(p_line_ids text[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' SET work_mem TO '32MB' AS $$
DECLARE upserted bigint; deleted bigint; scope text;
BEGIN
  scope := CASE WHEN p_line_ids IS NULL THEN 'true' ELSE 'v.bina_id = ANY($1)' END;
  EXECUTE format($sql$
    WITH fresh AS MATERIALIZED (
      SELECT v.bina_id, v.item_code, v.item_name, v.unit, v.quantity, v.unit_price, v.line_amount, v.currency,
        v.supplier_code, v.supplier_name, v.invoice_no, v.work_year, v.invoice_at, v.quarter, v.synced_at,
        lower(COALESCE(v.item_code,'')||' '||COALESCE(v.item_name,'')||' '||COALESCE(v.supplier_name,'')) AS search_plain,
        public.he_search_key(COALESCE(v.item_code,'')||'|'||COALESCE(v.item_name,'')||'|'||COALESCE(v.supplier_name,'')) AS search_key
      FROM public.mart_procurement_invoice_lines v
      WHERE %s
    ), removed AS (
      DELETE FROM public.mart_procurement_invoice_lines_mat m
      WHERE %s AND NOT EXISTS (SELECT 1 FROM fresh f WHERE f.bina_id = m.bina_id)
      RETURNING 1
    ), written AS (
      INSERT INTO public.mart_procurement_invoice_lines_mat AS m
      SELECT * FROM fresh
      ON CONFLICT (bina_id) DO UPDATE SET item_code = excluded.item_code, item_name = excluded.item_name,
        unit = excluded.unit, quantity = excluded.quantity, unit_price = excluded.unit_price,
        line_amount = excluded.line_amount, currency = excluded.currency, supplier_code = excluded.supplier_code,
        supplier_name = excluded.supplier_name, invoice_no = excluded.invoice_no, work_year = excluded.work_year,
        invoice_at = excluded.invoice_at, quarter = excluded.quarter, synced_at = excluded.synced_at,
        search_plain = excluded.search_plain, search_key = excluded.search_key
      WHERE (m.item_code, m.item_name, m.unit, m.quantity, m.unit_price, m.line_amount, m.currency, m.supplier_code,
             m.supplier_name, m.invoice_no, m.work_year, m.invoice_at, m.quarter, m.synced_at, m.search_plain, m.search_key)
        IS DISTINCT FROM
            (excluded.item_code, excluded.item_name, excluded.unit, excluded.quantity, excluded.unit_price,
             excluded.line_amount, excluded.currency, excluded.supplier_code, excluded.supplier_name, excluded.invoice_no,
             excluded.work_year, excluded.invoice_at, excluded.quarter, excluded.synced_at, excluded.search_plain,
             excluded.search_key)
      RETURNING 1
    )
    SELECT (SELECT count(*) FROM written), (SELECT count(*) FROM removed)
  $sql$, scope, replace(scope, 'v.bina_id', 'm.bina_id'))
  INTO upserted, deleted USING p_line_ids;
  RETURN jsonb_build_object('linesChecked', CASE WHEN p_line_ids IS NULL THEN NULL ELSE cardinality(p_line_ids) END,
    'linesWritten', upserted, 'linesRemoved', deleted);
END $$;

-- Convert the materialized view (once). The new table is built from the live view first, so readers keep the
-- old rows until the swap at the end of this transaction.
DO $convert$
DECLARE ext_schema text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_matviews WHERE schemaname = 'public' AND matviewname = 'mart_procurement_invoice_lines_mat') THEN
    DROP TABLE IF EXISTS public.mart_procurement_invoice_lines_store;
    CREATE TABLE public.mart_procurement_invoice_lines_store (
      bina_id text NOT NULL,
      item_code text, item_name text, unit text, quantity numeric, unit_price numeric, line_amount numeric, currency text,
      supplier_code integer, supplier_name text, invoice_no integer, work_year integer,
      invoice_at timestamptz, quarter date, synced_at timestamptz,
      search_plain text, search_key text
    );
    INSERT INTO public.mart_procurement_invoice_lines_store
    SELECT v.bina_id, v.item_code, v.item_name, v.unit, v.quantity, v.unit_price, v.line_amount, v.currency,
      v.supplier_code, v.supplier_name, v.invoice_no, v.work_year, v.invoice_at, v.quarter, v.synced_at,
      lower(COALESCE(v.item_code,'')||' '||COALESCE(v.item_name,'')||' '||COALESCE(v.supplier_name,'')),
      public.he_search_key(COALESCE(v.item_code,'')||'|'||COALESCE(v.item_name,'')||'|'||COALESCE(v.supplier_name,''))
    FROM public.mart_procurement_invoice_lines v;
    DROP MATERIALIZED VIEW public.mart_procurement_invoice_lines_mat;
    ALTER TABLE public.mart_procurement_invoice_lines_store RENAME TO mart_procurement_invoice_lines_mat;
    -- bina_id is the line's primary key and each line joins at most one header (the view excludes duplicates).
    ALTER TABLE public.mart_procurement_invoice_lines_mat ADD CONSTRAINT mart_procurement_invoice_lines_mat_pkey PRIMARY KEY (bina_id);
  END IF;
  CREATE INDEX IF NOT EXISTS mart_procurement_invoice_lines_mat_invoice_at ON public.mart_procurement_invoice_lines_mat (invoice_at DESC);
  CREATE INDEX IF NOT EXISTS mart_procurement_invoice_lines_mat_supplier ON public.mart_procurement_invoice_lines_mat (supplier_code, invoice_at DESC);
  SELECT n.nspname INTO ext_schema FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'pg_trgm';
  IF ext_schema IS NOT NULL THEN
    EXECUTE format('CREATE INDEX IF NOT EXISTS mart_procurement_invoice_lines_mat_search_key ON public.mart_procurement_invoice_lines_mat USING gin (search_key %I.gin_trgm_ops)', ext_schema);
    EXECUTE format('CREATE INDEX IF NOT EXISTS mart_procurement_invoice_lines_mat_search_plain ON public.mart_procurement_invoice_lines_mat USING gin (search_plain %I.gin_trgm_ops)', ext_schema);
  END IF;
END $convert$;
ALTER TABLE public.mart_procurement_invoice_lines_mat ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mart_procurement_invoice_lines_mat FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.mart_procurement_invoice_lines_mat TO service_role;
COMMENT ON TABLE public.mart_procurement_invoice_lines_mat IS
  'Stored rows of mart_procurement_invoice_lines plus search_plain / search_key. Kept current incrementally: triggers queue changed supplier-invoice rows, refresh_procurement_invoice_lines() re-joins them (called by /api/bina/sync after a change). rebuild_procurement_invoice_lines() recomputes all rows.';

-- Statement triggers: queue what changed (only rows the sync really changed reach a trigger). TRUNCATE of either
-- source table empties the stored lines at once.
CREATE OR REPLACE FUNCTION public.queue_procurement_invoice_lines()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS $$
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    -- No lines or no headers left: no line joins. Rows inserted later in the same transaction are queued as usual.
    DELETE FROM public.mart_procurement_invoice_lines_mat;
    RETURN NULL;
  END IF;
  IF TG_TABLE_NAME = 'bina_heshsapaknigrar' THEN
    IF TG_OP IN ('INSERT', 'UPDATE') THEN
      INSERT INTO public.procurement_invoice_lines_queue (line_bina_id) SELECT DISTINCT bina_id FROM new_rows;
    END IF;
    IF TG_OP = 'DELETE' THEN
      INSERT INTO public.procurement_invoice_lines_queue (line_bina_id) SELECT DISTINCT bina_id FROM old_rows;
    ELSIF TG_OP = 'UPDATE' THEN
      INSERT INTO public.procurement_invoice_lines_queue (line_bina_id)
      SELECT DISTINCT o.bina_id FROM old_rows o WHERE NOT EXISTS (SELECT 1 FROM new_rows n WHERE n.bina_id = o.bina_id);
    END IF;
  ELSE
    -- A header change can add, remove or re-price every line of its invoice (and of the old key, if it moved).
    IF TG_OP IN ('INSERT', 'UPDATE') THEN
      INSERT INTO public.procurement_invoice_lines_queue (invoice_no, work_year, supplier_code)
      SELECT DISTINCT data->>'MisparHeshSapak', data->>'ShnatAvoda', data->>'KodSapak' FROM new_rows
      WHERE data->>'MisparHeshSapak' IS NOT NULL AND data->>'ShnatAvoda' IS NOT NULL AND data->>'KodSapak' IS NOT NULL;
    END IF;
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
      INSERT INTO public.procurement_invoice_lines_queue (invoice_no, work_year, supplier_code)
      SELECT DISTINCT data->>'MisparHeshSapak', data->>'ShnatAvoda', data->>'KodSapak' FROM old_rows
      WHERE data->>'MisparHeshSapak' IS NOT NULL AND data->>'ShnatAvoda' IS NOT NULL AND data->>'KodSapak' IS NOT NULL;
    END IF;
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS procurement_lines_queue_insert ON public.bina_heshsapaknigrar;
DROP TRIGGER IF EXISTS procurement_lines_queue_update ON public.bina_heshsapaknigrar;
DROP TRIGGER IF EXISTS procurement_lines_queue_delete ON public.bina_heshsapaknigrar;
DROP TRIGGER IF EXISTS procurement_lines_queue_insert ON public.bina_heshsapakrashi;
DROP TRIGGER IF EXISTS procurement_lines_queue_update ON public.bina_heshsapakrashi;
DROP TRIGGER IF EXISTS procurement_lines_queue_delete ON public.bina_heshsapakrashi;
DROP TRIGGER IF EXISTS procurement_lines_queue_truncate ON public.bina_heshsapaknigrar;
DROP TRIGGER IF EXISTS procurement_lines_queue_truncate ON public.bina_heshsapakrashi;
CREATE TRIGGER procurement_lines_queue_insert AFTER INSERT ON public.bina_heshsapaknigrar
  REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_procurement_invoice_lines();
CREATE TRIGGER procurement_lines_queue_update AFTER UPDATE ON public.bina_heshsapaknigrar
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_procurement_invoice_lines();
CREATE TRIGGER procurement_lines_queue_delete AFTER DELETE ON public.bina_heshsapaknigrar
  REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_procurement_invoice_lines();
CREATE TRIGGER procurement_lines_queue_insert AFTER INSERT ON public.bina_heshsapakrashi
  REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_procurement_invoice_lines();
CREATE TRIGGER procurement_lines_queue_update AFTER UPDATE ON public.bina_heshsapakrashi
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_procurement_invoice_lines();
CREATE TRIGGER procurement_lines_queue_delete AFTER DELETE ON public.bina_heshsapakrashi
  REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_procurement_invoice_lines();
CREATE TRIGGER procurement_lines_queue_truncate AFTER TRUNCATE ON public.bina_heshsapaknigrar
  FOR EACH STATEMENT EXECUTE FUNCTION public.queue_procurement_invoice_lines();
CREATE TRIGGER procurement_lines_queue_truncate AFTER TRUNCATE ON public.bina_heshsapakrashi
  FOR EACH STATEMENT EXECUTE FUNCTION public.queue_procurement_invoice_lines();

-- Same name, same JSON keys (rows, refreshedAt, durationMs, paperCatalogAdded, paperCatalogError) as before.
CREATE OR REPLACE FUNCTION public.refresh_procurement_invoice_lines()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' SET statement_timeout TO '120s' SET work_mem TO '32MB' AS $$
DECLARE started timestamptz := clock_timestamp(); total bigint; paper_added integer; paper_error text;
  last_id bigint; ids text[]; applied jsonb;
BEGIN
  -- One refresh at a time; a queued change committed after this snapshot waits for the next call.
  PERFORM pg_advisory_xact_lock(hashtextextended('refresh_procurement_invoice_lines', 0));
  SELECT max(id) INTO last_id FROM public.procurement_invoice_lines_queue;
  IF last_id IS NOT NULL THEN
    WITH taken AS (
      DELETE FROM public.procurement_invoice_lines_queue WHERE id <= last_id
      RETURNING line_bina_id, invoice_no, work_year, supplier_code
    ), keys AS (
      SELECT DISTINCT invoice_no, work_year, supplier_code FROM taken WHERE line_bina_id IS NULL
    )
    SELECT array_agg(DISTINCT x.bina_id) INTO ids FROM (
      SELECT line_bina_id AS bina_id FROM taken WHERE line_bina_id IS NOT NULL
      UNION ALL
      SELECT l.bina_id FROM keys k
      JOIN public.bina_heshsapaknigrar l
        ON (l.data->>'KodSug') = k.invoice_no AND (l.data->>'ShnatAvoda') = k.work_year AND (l.data->>'KodSapak') = k.supplier_code
    ) x;
    IF ids IS NOT NULL THEN applied := public.apply_procurement_invoice_lines(ids); END IF;
  END IF;
  SELECT count(*) INTO total FROM public.mart_procurement_invoice_lines_mat;
  BEGIN
    paper_added := public.refresh_paper_item_catalog();
  EXCEPTION WHEN OTHERS THEN
    paper_error := SQLERRM;
    RAISE WARNING 'refresh_paper_item_catalog failed: %', SQLERRM;
  END;
  RETURN jsonb_build_object('rows', total, 'refreshedAt', clock_timestamp(),
    'durationMs', round(extract(epoch FROM clock_timestamp() - started) * 1000),
    'paperCatalogAdded', paper_added, 'paperCatalogError', paper_error,
    'linesChecked', COALESCE((applied->>'linesChecked')::int, 0), 'linesWritten', COALESCE((applied->>'linesWritten')::int, 0),
    'linesRemoved', COALESCE((applied->>'linesRemoved')::int, 0));
END $$;

-- Manual repair / proof: recompute every stored line from the live view (changes only rows that differ).
CREATE OR REPLACE FUNCTION public.rebuild_procurement_invoice_lines()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' SET statement_timeout TO '300s' SET work_mem TO '64MB' AS $$
DECLARE applied jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('refresh_procurement_invoice_lines', 0));
  DELETE FROM public.procurement_invoice_lines_queue;
  applied := public.apply_procurement_invoice_lines(NULL);
  RETURN applied || jsonb_build_object('rows', (SELECT count(*) FROM public.mart_procurement_invoice_lines_mat));
END $$;

REVOKE ALL ON FUNCTION public.apply_procurement_invoice_lines(text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.queue_procurement_invoice_lines() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.refresh_procurement_invoice_lines() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_procurement_invoice_lines() TO service_role;
REVOKE ALL ON FUNCTION public.rebuild_procurement_invoice_lines() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rebuild_procurement_invoice_lines() TO service_role;
REVOKE ALL ON FUNCTION public.prune_bina_sync_history(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prune_bina_sync_history(integer, integer) TO service_role;

-------------------------------------------------------------------------------------------------------------
-- 4. get_procurement_data_check reads the stored lines (it re-joined the BINA JSONB tables on every call).
--    search_plain = lower(item_code||' '||item_name||' '||supplier_name) and search_key = he_search_key(
--    item_code||'|'||item_name||'|'||supplier_name) are exactly the haystacks the old expressions built.
-------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_procurement_data_check(date_from date, date_to date, search_text text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
 SET statement_timeout TO '15s'
 SET work_mem TO '32MB'
AS $function$
WITH params AS (
 SELECT date_from AS f,date_to AS t,lower(COALESCE(search_text,'')) AS s,COALESCE(search_text,'') AS raw_s,
 -- Hebrew-tolerant fallback only when no invoice line in the range matches the plain search.
 (length(public.he_search_key(COALESCE(search_text,'')))>=3 AND NOT EXISTS (SELECT 1 FROM public.mart_procurement_invoice_lines_mat x
   WHERE x.invoice_at>=date_from AND x.invoice_at<date_to+1
   AND strpos(x.search_plain,lower(COALESCE(search_text,'')))>0)) AS use_key,
 (date_from IS NOT NULL AND date_to IS NOT NULL AND date_from<=date_to AND date_to-date_from<=3660) AS ok
), contracts AS (
 SELECT source_table,supports_full_snapshot,known_gap FROM public.bina_source_contracts
), inv_all AS MATERIALIZED (
 SELECT l.invoice_at,l.unit,l.quantity,l.supplier_code,l.currency FROM public.mart_procurement_invoice_lines_mat l,params p
 WHERE p.ok AND (l.invoice_at IS NULL OR (l.invoice_at>=p.f AND l.invoice_at<p.t+1))
 AND (p.s='' OR strpos(l.search_plain,p.s)>0 OR (p.use_key AND strpos(l.search_key,public.he_search_key(p.raw_s))>0))
 AND (NULLIF(NULLIF(btrim(l.item_code),''),'_') IS NOT NULL
   OR COALESCE(l.quantity,0)<>0 OR COALESCE(l.unit_price,0)<>0 OR COALESCE(l.line_amount,0)<>0)
), inv AS (
 SELECT
  count(*) FILTER(WHERE i.invoice_at>=p.f AND i.invoice_at<p.t+1) n,
  count(*) FILTER(WHERE i.invoice_at IS NULL) undated,
  count(*) FILTER(WHERE i.invoice_at>=p.f AND i.invoice_at<p.t+1 AND i.unit IS NULL) no_unit,
  count(*) FILTER(WHERE i.invoice_at>=p.f AND i.invoice_at<p.t+1 AND i.quantity IS NULL) no_qty,
  count(*) FILTER(WHERE i.invoice_at>=p.f AND i.invoice_at<p.t+1 AND i.supplier_code IS NULL) no_supplier,
  count(*) FILTER(WHERE i.invoice_at>=p.f AND i.invoice_at<p.t+1 AND i.currency='UNKNOWN') no_currency,
  min(i.invoice_at) FILTER(WHERE i.invoice_at>=p.f AND i.invoice_at<p.t+1)::date first_date,
  max(i.invoice_at) FILTER(WHERE i.invoice_at>=p.f AND i.invoice_at<p.t+1)::date last_date
 FROM inv_all i CROSS JOIN params p
), req AS (
 SELECT count(*) n,
  count(*) FILTER(WHERE r.quantity IS NULL) no_qty,
  count(*) FILTER(WHERE r.supplier_code IS NULL) no_supplier,
  count(*) FILTER(WHERE NULLIF(NULLIF(btrim(r.currency),''),'0') IS NULL) no_currency
 FROM public.stg_bina_purchase_request_lines r,params p
 WHERE p.ok AND (p.s='' OR strpos(lower(COALESCE(r.item_code,'')||' '||COALESCE(r.item_name,'')||' '||COALESCE(r.supplier_name,'')),p.s)>0 OR (p.use_key AND public.he_key_contains(COALESCE(r.item_code,'')||'|'||COALESCE(r.item_name,'')||'|'||COALESCE(r.supplier_name,''),p.raw_s)))
), rcpt_all AS MATERIALIZED (
 SELECT g.* FROM public.stg_bina_goods_receipts g,params p
 WHERE p.ok AND (g.receipt_at IS NULL OR (g.receipt_at>=p.f AND g.receipt_at<p.t+1))
 AND (p.s='' OR strpos(lower(COALESCE(g.supplier_name,'')),p.s)>0 OR (p.use_key AND public.he_key_contains(g.supplier_name,p.raw_s)))
), rcpt AS (
 SELECT
  count(*) FILTER(WHERE g.receipt_at>=p.f AND g.receipt_at<p.t+1) n,
  count(*) FILTER(WHERE g.receipt_at IS NULL) undated,
  count(*) FILTER(WHERE g.receipt_at>=p.f AND g.receipt_at<p.t+1 AND g.supplier_code IS NULL) no_supplier,
  min(g.receipt_at) FILTER(WHERE g.receipt_at>=p.f AND g.receipt_at<p.t+1)::date first_date,
  max(g.receipt_at) FILTER(WHERE g.receipt_at>=p.f AND g.receipt_at<p.t+1)::date last_date
 FROM rcpt_all g CROSS JOIN params p
), sync AS (
 SELECT
  (SELECT max(synced_at) FROM public.bina_heshsapaknigrar) inv_sync,
  (SELECT max(synced_at) FROM public.bina_bakashanigrar) req_sync,
  (SELECT max(synced_at) FROM public.bina_tovinrashi) rcpt_sync,
  (SELECT max(synced_at) FROM public.bina_tovinnigrar) rline_sync,
  (SELECT count(*) FROM public.bina_tovinnigrar) rline_rows,
  (SELECT max(synced_at) FROM public.bina_tmsapaknigrar) tm_sync,
  (SELECT count(*) FROM public.bina_tmsapaknigrar) tm_rows
), not_mapped AS (SELECT jsonb_build_object('status','not_mapped') v),
not_on_grain AS (SELECT jsonb_build_object('status','not_on_grain') v)
SELECT jsonb_build_object(
 'from',p.f,'to',p.t,'search',p.s,'valid',p.ok,'generatedAt',now(),
 'rules',jsonb_build_object(
  'grains','Grains are never summed together. A receipt is not a purchase order; a purchase request is not a purchase order.',
  'pct','pct = missing / total within this grain and filter; null when total is 0',
  'not_mapped','the column exists in BINA but its name is not identified in this system yet; nothing is guessed',
  'not_on_grain','this grain does not carry the field (for example receipt headers carry no item or quantity)',
  'undatedRows','rows with no business date; they cannot fall inside any date range and are reported separately'),
 'grains',jsonb_build_array(
  jsonb_build_object('grain','supplier_invoice_line','grainLabel','חשבונית ספק','sourceTables',jsonb_build_array('HeshSapakRashi','HeshSapakNigrar'),
   'status','synced','rows',inv.n,'undatedRows',inv.undated,'dateFilterApplied',true,'searchApplied','item_code_name_supplier',
   'firstDate',inv.first_date,'lastDate',inv.last_date,'latestSync',sync.inv_sync,
   'recentWindowSample',NOT COALESCE((SELECT supports_full_snapshot FROM contracts WHERE source_table='HeshSapakNigrar'),false),
   'knownGap',(SELECT known_gap FROM contracts WHERE source_table='HeshSapakNigrar'),
   'missing',jsonb_build_object('unit',procurement_check_measure(inv.no_unit,inv.n),'quantity',procurement_check_measure(inv.no_qty,inv.n),
    'supplier',procurement_check_measure(inv.no_supplier,inv.n),'date',procurement_check_measure(inv.undated,inv.n+inv.undated),
    'currency',procurement_check_measure(inv.no_currency,inv.n))),
  jsonb_build_object('grain','purchase_request_line','grainLabel','בקשת רכש','sourceTables',jsonb_build_array('BakashaNigrar'),
   'status','synced','rows',req.n,'undatedRows',req.n,'dateFilterApplied',false,'searchApplied','item_code_name_supplier',
   'firstDate',NULL,'lastDate',NULL,'latestSync',sync.req_sync,
   'recentWindowSample',NOT COALESCE((SELECT supports_full_snapshot FROM contracts WHERE source_table='BakashaNigrar'),false),
   'knownGap','request lines carry no business date in this system; the request header with its date is not synced',
   'missing',jsonb_build_object('unit',(SELECT v FROM not_mapped),'quantity',procurement_check_measure(req.no_qty,req.n),
    'supplier',procurement_check_measure(req.no_supplier,req.n),'date',procurement_check_measure(req.n,req.n),
    'currency',procurement_check_measure(req.no_currency,req.n))),
  jsonb_build_object('grain','goods_receipt_header','grainLabel','תעודת קליטה','sourceTables',jsonb_build_array('TovinRashi'),
   'status','synced','rows',rcpt.n,'undatedRows',rcpt.undated,'dateFilterApplied',true,'searchApplied','supplier_name_only',
   'firstDate',rcpt.first_date,'lastDate',rcpt.last_date,'latestSync',sync.rcpt_sync,
   'recentWindowSample',NOT COALESCE((SELECT supports_full_snapshot FROM contracts WHERE source_table='TovinRashi'),false),
   'knownGap','receipt headers carry no item or quantity; their status text is not an order type',
   'missing',jsonb_build_object('unit',(SELECT v FROM not_on_grain),'quantity',(SELECT v FROM not_on_grain),
    'supplier',procurement_check_measure(rcpt.no_supplier,rcpt.n),'date',procurement_check_measure(rcpt.undated,rcpt.n+rcpt.undated),
    'currency',(SELECT v FROM not_on_grain))),
  jsonb_build_object('grain','goods_receipt_line','grainLabel','תעודת קליטה (שורות)','sourceTables',jsonb_build_array('TovinNigrar'),
   'status','synced_unmapped','rows',sync.rline_rows,'undatedRows',NULL,'dateFilterApplied',false,'searchApplied','not_applicable',
   'firstDate',NULL,'lastDate',NULL,'latestSync',sync.rline_sync,
   'recentWindowSample',NOT COALESCE((SELECT supports_full_snapshot FROM contracts WHERE source_table='TovinNigrar'),false),
   'knownGap','item, quantity, unit and receipt-header link columns not identified yet (needs BINA discovery); rows are counted only',
   'missing',jsonb_build_object('unit',(SELECT v FROM not_mapped),'quantity',(SELECT v FROM not_mapped),
    'supplier',(SELECT v FROM not_mapped),'date',(SELECT v FROM not_mapped),'currency',(SELECT v FROM not_mapped))),
  jsonb_build_object('grain','supplier_commitment_line','grainLabel','שורות ספק (משמעות טרם אומתה)','sourceTables',jsonb_build_array('TMSapakNigrar'),
   'status','synced_unmapped','rows',sync.tm_rows,'undatedRows',NULL,'dateFilterApplied',false,'searchApplied','not_applicable',
   'firstDate',NULL,'lastDate',NULL,'latestSync',sync.tm_sync,
   'recentWindowSample',NOT COALESCE((SELECT supports_full_snapshot FROM contracts WHERE source_table='TMSapakNigrar'),false),
   'knownGap','meaning and columns not confirmed (needs BINA discovery); rows are counted only',
   'missing',jsonb_build_object('unit',(SELECT v FROM not_mapped),'quantity',(SELECT v FROM not_mapped),
    'supplier',(SELECT v FROM not_mapped),'date',(SELECT v FROM not_mapped),'currency',(SELECT v FROM not_mapped))),
  jsonb_build_object('grain','purchase_order_line','grainLabel','הזמנת רכש','sourceTables','[]'::jsonb,
   'status','not_synced','rows',NULL,'undatedRows',NULL,'dateFilterApplied',false,'searchApplied','not_applicable',
   'firstDate',NULL,'lastDate',NULL,'latestSync',NULL,'recentWindowSample',NULL,
   'knownGap','purchase-order tables are not synced from BINA yet',
   'missing',jsonb_build_object('unit',(SELECT v FROM not_mapped),'quantity',(SELECT v FROM not_mapped),
    'supplier',(SELECT v FROM not_mapped),'date',(SELECT v FROM not_mapped),'currency',(SELECT v FROM not_mapped)))
 ))
FROM params p,inv,req,rcpt,sync;
$function$;

-------------------------------------------------------------------------------------------------------------
-- 5. Function-local work_mem for the heavy RPCs (every overload; same results, no temp files).
-------------------------------------------------------------------------------------------------------------
DO $workmem$
DECLARE f regprocedure;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN ('get_procurement_analysis', 'get_procurement_invoice_lines', 'get_paper_analysis_v1', 'get_landed_costs',
        'get_admin_dashboard', 'rpc_bina_production_dashboard', 'rpc_bina_dashboard_summary_v2', 'search_sales_client_activity',
        'search_sales_client_activity_scoped', 'refresh_paper_item_catalog', 'get_sales_dashboard_summary')
  LOOP
    EXECUTE format('ALTER FUNCTION %s SET work_mem = %L', f, '32MB');
  END LOOP;
END $workmem$;

-------------------------------------------------------------------------------------------------------------
-- 6. mart_sales_client_activity_scoped: invoice revenue by one equality key instead of an OR join.
--    Old rule: (p.code IS NOT NULL AND s.code = p.code) OR (p.code IS NULL AND s.code IS NULL AND
--    lower(trim(s.name)) = lower(trim(p.name))). The key 'c:'||code when a code exists, else 'n:'||lower(trim(name)),
--    matches exactly the same pairs (the prefixes keep a code from ever matching a name).
-------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.mart_sales_client_activity_scoped AS
WITH activity_money AS (
  SELECT
    client_ref,
    COALESCE(SUM(estimated_revenue) FILTER (WHERE status IN ('new', 'open', 'follow_up')), 0)::numeric AS estimated_pipeline,
    COALESCE(SUM(actual_revenue) FILTER (WHERE status = 'won'), 0)::numeric AS won_revenue
  FROM public.mart_sales_client_touch_history
  GROUP BY client_ref
),
invoice_money AS (
  SELECT
    p.client_ref,
    COALESCE(SUM(s.total_amount), 0)::numeric AS invoice_revenue
  FROM public.mart_sales_client_profile p
  JOIN public.mart_bina_sales_status s
    ON CASE WHEN s.customer_code IS NOT NULL THEN 'c:' || s.customer_code::text ELSE 'n:' || lower(trim(s.customer_name)) END
     = CASE WHEN p.customer_code IS NOT NULL THEN 'c:' || p.customer_code::text ELSE 'n:' || lower(trim(p.customer_name)) END
  GROUP BY p.client_ref
)
SELECT
  p.customer_code,
  p.customer_name,
  p.current_invoice_row_count::integer AS invoice_count,
  COALESCE(i.invoice_revenue, 0)::numeric AS invoice_revenue,
  p.last_invoice_at,
  p.activity_count::integer AS activity_count,
  COALESCE(a.estimated_pipeline, 0)::numeric AS estimated_pipeline,
  p.last_activity_at,
  p.account_manager AS salesperson,
  p.customer_group,
  p.customer_status,
  p.bookkeeping_no,
  p.opened_at,
  COALESCE(p.directory_source, CASE WHEN p.activity_count > 0 THEN 'manual_activity' ELSE 'bina' END) AS name_source,
  (
    COALESCE(i.invoice_revenue, 0)
    + COALESCE(a.estimated_pipeline, 0)
    + COALESCE(a.won_revenue, 0)
    + (p.activity_count::numeric * 1000)
    + (p.current_invoice_row_count::numeric * 250)
  ) AS combined_score,
  p.local_client_id,
  p.contact_person
FROM public.mart_sales_client_profile p
LEFT JOIN activity_money a ON a.client_ref = p.client_ref
LEFT JOIN invoice_money i ON i.client_ref = p.client_ref;

-------------------------------------------------------------------------------------------------------------
-- 7. Work-order list order (lib/data/bina.ts fetchBinaWorkOrders: received_at DESC NULLS LAST, work_order_id
--    DESC NULLS LAST, bina_id).
-------------------------------------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_bina_projection_work_orders_list_order
  ON public.bina_projection_work_orders (received_at DESC NULLS LAST, work_order_id DESC NULLS LAST, bina_id);

-------------------------------------------------------------------------------------------------------------
-- 8. Unused whole-document GIN indexes on the BINA landing tables, and exact duplicate indexes.
--    (No view, function or app query filters bina_*.data with @>, ?, ?| or ?&; every read uses ->> on
--    expression or generated-column btree indexes.)
-------------------------------------------------------------------------------------------------------------
DO $gin$
DECLARE ix record;
BEGIN
  FOR ix IN
    SELECT i.indexrelid::regclass AS name FROM pg_index i
    JOIN pg_class t ON t.oid = i.indrelid JOIN pg_class c ON c.oid = i.indexrelid
    WHERE t.relnamespace = 'public'::regnamespace AND t.relname LIKE 'bina\_%'
      AND c.relname = t.relname || '_data_gin'
      AND pg_get_indexdef(i.indexrelid) LIKE '%USING gin (data)'
      AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid = i.indexrelid)
  LOOP
    EXECUTE format('DROP INDEX IF EXISTS %s', ix.name);
  END LOOP;
END $gin$;
-- Duplicates (each identical to the index kept beside it):
--   idx_sales_activity_logs_local_client_event = idx_sales_activity_logs_local_client
--   idx_sales_activity_viewer_event            = idx_sales_activity_logs_sales_user_event_at
--   idx_bina_orders_latest_work_order          = idx_bina_dfhazmrashi_work_order_expr
--   idx_bina_mishloahrashi_order_history       = idx_bina_mishloahrashi_work_order_expr
DO $dupes$
DECLARE pair text[];
BEGIN
  FOREACH pair SLICE 1 IN ARRAY ARRAY[
    ['idx_sales_activity_logs_local_client_event', 'idx_sales_activity_logs_local_client'],
    ['idx_sales_activity_viewer_event', 'idx_sales_activity_logs_sales_user_event_at'],
    ['idx_bina_orders_latest_work_order', 'idx_bina_dfhazmrashi_work_order_expr'],
    ['idx_bina_mishloahrashi_order_history', 'idx_bina_mishloahrashi_work_order_expr']]
  LOOP
    -- Drop only while the twin exists with the same table, columns, expressions, predicate and opclasses.
    IF EXISTS (
      SELECT 1 FROM pg_index a JOIN pg_index b ON a.indrelid = b.indrelid
      WHERE a.indexrelid = to_regclass('public.' || pair[1]) AND b.indexrelid = to_regclass('public.' || pair[2])
        AND a.indkey::text = b.indkey::text AND a.indclass::text = b.indclass::text AND a.indisunique = b.indisunique
        AND COALESCE(pg_get_expr(a.indexprs, a.indrelid), '') = COALESCE(pg_get_expr(b.indexprs, b.indrelid), '')
        AND COALESCE(pg_get_expr(a.indpred, a.indrelid), '') = COALESCE(pg_get_expr(b.indpred, b.indrelid), '')
        AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid = a.indexrelid)
    ) THEN
      EXECUTE format('DROP INDEX IF EXISTS public.%I', pair[1]);
    END IF;
  END LOOP;
END $dupes$;

-------------------------------------------------------------------------------------------------------------
-- 9. Leftover diagnostic table from a one-off EXPLAIN run (never referenced by code or migrations).
-------------------------------------------------------------------------------------------------------------
DROP TABLE IF EXISTS public.bina_dashboard_explain;

COMMIT;
NOTIFY pgrst, 'reload schema';

-- First pass of the retention (bounded; the admin-notifications cron continues it). Separate statement: a
-- failure here never undoes the changes above.
SELECT public.prune_bina_sync_history(30, 200000);
