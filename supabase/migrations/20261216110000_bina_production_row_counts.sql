-- Work-order list / incoming orders without a per-order count over the production-control rows (perf, Dec 2026).
--
-- mart_bina_work_order_status counted, for every candidate order, its rows in stg_bina_production_rows (a UNION ALL
-- over bina_dfshelita and bina_dfhazmglyonot) in a lateral subquery, before the caller's ORDER BY ... LIMIT could
-- apply. The incoming list (GET /api/admin/bina/work-orders?incoming=true) therefore probed both BINA tables for
-- every open order on every page and count, and so did the 10 other views built on this one.
--
-- Now bina_production_row_counts stores that count per work order. Statement triggers on the two BINA tables
-- recompute it, exactly, for the work orders a sync statement touched (old and new reporting_work_order_id), inside
-- the same transaction, so it is never behind the source. The view keeps its name, columns, types and rows:
-- COALESCE(count, 0) exactly as before (an order with no rows, or no work_order_id, reads 0).
-- rebuild_bina_production_row_counts() recomputes every count and reports how many differed (0 when exact).
-- Idempotent: every step can run again.
BEGIN; SET LOCAL lock_timeout = '5s'; SET LOCAL work_mem = '64MB';

CREATE TABLE IF NOT EXISTS public.bina_production_row_counts (
  work_order_id integer PRIMARY KEY,
  row_count bigint NOT NULL
);
ALTER TABLE public.bina_production_row_counts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bina_production_row_counts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.bina_production_row_counts TO service_role;
COMMENT ON TABLE public.bina_production_row_counts IS
  'Rows of stg_bina_production_rows (bina_dfshelita + bina_dfhazmglyonot) per reporting_work_order_id, for mart_bina_work_order_status.bina_production_row_count. Kept exact by statement triggers on both tables. rebuild_bina_production_row_counts() recomputes all.';

-- Recompute the counts of the given work orders (NULL = all). Writes only differing counts, deletes zero counts.
CREATE OR REPLACE FUNCTION public.apply_bina_production_row_counts(p_ids integer[])
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS $$
DECLARE scope text; changed integer;
BEGIN
  IF p_ids IS NOT NULL AND cardinality(p_ids) = 0 THEN RETURN 0; END IF;
  scope := CASE WHEN p_ids IS NULL THEN 'IS NOT NULL' ELSE '= ANY($1)' END;
  EXECUTE format($sql$
    WITH fresh AS MATERIALIZED (
      SELECT x.work_order_id, count(*) AS row_count FROM (
        SELECT s.reporting_work_order_id AS work_order_id FROM public.bina_dfshelita s WHERE s.reporting_work_order_id %1$s
        UNION ALL
        SELECT g.reporting_work_order_id FROM public.bina_dfhazmglyonot g WHERE g.reporting_work_order_id %1$s
      ) x GROUP BY x.work_order_id
    ), removed AS (
      DELETE FROM public.bina_production_row_counts c
      WHERE c.work_order_id %1$s AND NOT EXISTS (SELECT 1 FROM fresh f WHERE f.work_order_id = c.work_order_id)
      RETURNING 1
    ), written AS (
      INSERT INTO public.bina_production_row_counts AS c SELECT * FROM fresh
      ON CONFLICT (work_order_id) DO UPDATE SET row_count = excluded.row_count
      WHERE c.row_count IS DISTINCT FROM excluded.row_count
      RETURNING 1
    )
    SELECT (SELECT count(*) FROM written) + (SELECT count(*) FROM removed)
  $sql$, scope)
  INTO changed USING p_ids;
  RETURN changed;
END $$;

CREATE OR REPLACE FUNCTION public.bina_production_row_counts_sync()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS $$
DECLARE ids integer[];
BEGIN
  IF TG_OP = 'TRUNCATE' THEN PERFORM public.apply_bina_production_row_counts(NULL); RETURN NULL; END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT array_agg(DISTINCT n.reporting_work_order_id) INTO ids FROM new_rows n WHERE n.reporting_work_order_id IS NOT NULL;
  ELSIF TG_OP = 'DELETE' THEN
    SELECT array_agg(DISTINCT o.reporting_work_order_id) INTO ids FROM old_rows o WHERE o.reporting_work_order_id IS NOT NULL;
  ELSE
    SELECT array_agg(DISTINCT x.id) INTO ids FROM (
      SELECT n.reporting_work_order_id AS id FROM new_rows n
      UNION ALL SELECT o.reporting_work_order_id FROM old_rows o
    ) x WHERE x.id IS NOT NULL;
  END IF;
  IF ids IS NOT NULL THEN PERFORM public.apply_bina_production_row_counts(ids); END IF;
  RETURN NULL;
END $$;

LOCK TABLE public.bina_dfshelita, public.bina_dfhazmglyonot IN SHARE ROW EXCLUSIVE MODE;

DO $triggers$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['bina_dfshelita', 'bina_dfhazmglyonot'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS production_row_counts_insert ON public.%I', t);
    EXECUTE format('DROP TRIGGER IF EXISTS production_row_counts_update ON public.%I', t);
    EXECUTE format('DROP TRIGGER IF EXISTS production_row_counts_delete ON public.%I', t);
    EXECUTE format('DROP TRIGGER IF EXISTS production_row_counts_truncate ON public.%I', t);
    EXECUTE format('CREATE TRIGGER production_row_counts_insert AFTER INSERT ON public.%I REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.bina_production_row_counts_sync()', t);
    EXECUTE format('CREATE TRIGGER production_row_counts_update AFTER UPDATE ON public.%I REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.bina_production_row_counts_sync()', t);
    EXECUTE format('CREATE TRIGGER production_row_counts_delete AFTER DELETE ON public.%I REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION public.bina_production_row_counts_sync()', t);
    EXECUTE format('CREATE TRIGGER production_row_counts_truncate AFTER TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.bina_production_row_counts_sync()', t);
  END LOOP;
END $triggers$;

SELECT public.apply_bina_production_row_counts(NULL);

CREATE OR REPLACE FUNCTION public.rebuild_bina_production_row_counts()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' SET statement_timeout TO '300s' SET work_mem TO '64MB' AS $$
DECLARE changed integer;
BEGIN
  changed := public.apply_bina_production_row_counts(NULL);
  RETURN jsonb_build_object('rowsChanged', changed, 'rows', (SELECT count(*) FROM public.bina_production_row_counts));
END $$;

REVOKE ALL ON FUNCTION public.apply_bina_production_row_counts(integer[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bina_production_row_counts_sync() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rebuild_bina_production_row_counts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rebuild_bina_production_row_counts() TO service_role;

-- Same name, columns, types and rows; only the production-row count comes from the stored counts.
CREATE OR REPLACE VIEW public.mart_bina_work_order_status WITH (security_invoker = true) AS
SELECT wo.bina_id,
  wo.work_order_id,
  wo.customer_name,
  wo.customer_code,
  wo.title,
  wo.customer_order_ref,
  wo.status_code,
  wo.status_text,
  wo.quantity AS bina_quantity,
  wo.created_at,
  wo.due_at,
  wo.synced_at,
  j.id AS gestelit_job_id,
  j.job_number AS gestelit_job_number,
  j.due_date AS gestelit_due_date,
  COALESCE(ji.item_count, 0::bigint) AS gestelit_item_count,
  COALESCE(ji.planned_quantity, 0::numeric) AS gestelit_planned_quantity,
  COALESCE(ji.completed_good, 0::numeric) AS gestelit_completed_good,
  COALESCE(pr.row_count, 0::bigint) AS bina_production_row_count,
  CASE
    WHEN j.id IS NULL THEN 'not_imported'::text
    WHEN wo.quantity IS NOT NULL AND ji.planned_quantity IS NOT NULL AND wo.quantity <> ji.planned_quantity THEN 'quantity_mismatch'::text
    WHEN wo.due_at IS NOT NULL AND wo.due_at < now() AND COALESCE(ji.completed_good, 0::numeric) < COALESCE(NULLIF(ji.planned_quantity, 0::numeric), wo.quantity, 1::numeric) THEN 'at_risk'::text
    ELSE 'linked'::text
  END AS link_status,
  wo.received_at
FROM public.stg_bina_work_orders wo
LEFT JOIN public.jobs j ON j.job_number = wo.work_order_id::text
LEFT JOIN (
  SELECT i.job_id,
    count(*) AS item_count,
    sum(i.planned_quantity)::numeric AS planned_quantity,
    sum(COALESCE(p.completed_good, 0))::numeric AS completed_good
  FROM public.job_items i
  LEFT JOIN public.job_item_progress p ON p.job_item_id = i.id
  WHERE i.is_active = true
  GROUP BY i.job_id
) ji ON ji.job_id = j.id
LEFT JOIN public.bina_production_row_counts pr ON pr.work_order_id = wo.work_order_id;

REVOKE ALL ON public.mart_bina_work_order_status FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.mart_bina_work_order_status TO service_role;

ANALYZE public.bina_production_row_counts;
COMMIT;
NOTIFY pgrst, 'reload schema';
