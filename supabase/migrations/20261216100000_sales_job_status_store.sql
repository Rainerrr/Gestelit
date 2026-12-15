-- Sales "where is my job" (mart_sales_job_status) without the per-row subplans (perf, Dec 2026).
--
-- The view computed, for every one of ~28.7k BINA production orders, the Gestelit job link (latest release audit,
-- else a job with the same number), the latest delivery and then the floor laterals. The link expression was
-- re-evaluated inside every later lateral, so a team list (WHERE is_open ORDER BY received_at LIMIT 200) read
-- ~84k buffers and production timed out (statement_timeout 8 s) whenever the database was busy.
--
-- Now:
--   * mart_sales_job_status_mat stores, per order, what only changes with the BINA sync or with a job
--     release: the order's own columns, the job link (job_id) and the latest delivery. Row triggers keep it
--     exact at all times, inside the writing transaction:
--       - bina_projection_work_orders (written by the sync's projection triggers): that order;
--       - bina_projection_deliveries: the orders with that work_order_id;
--       - jobs (INSERT, DELETE, UPDATE OF job_number / is_test) and bina_import_audit: the orders they link.
--     There is no queue and no refresh call: the stored rows are never behind the source tables.
--   * The view keeps its name, columns, column order, types and rows. It reads the stored rows and joins live
--     what app users change (account assignments) and what is cheap per row (customer name cache, client
--     group); the floor laterals (release date, progress, current station) stay live and run only for orders
--     that have a job (a NULL job_id probes nothing). So floor state, assignments and due flags are as current as
--     before.
--   * rebuild_sales_job_status_store() recomputes every stored row and reports how many differed (0 when the
--     triggers are exact): a repair and a proof, safe to run any time.
-- Grants follow 20261215100000_close_anon_access.sql: nothing for anon/authenticated, service_role reads; the view
-- keeps security_invoker = true.
-- Idempotent: every step can run again.
BEGIN; SET LOCAL lock_timeout = '5s'; SET LOCAL work_mem = '64MB';

CREATE TABLE IF NOT EXISTS public.mart_sales_job_status_mat (
  bina_id text PRIMARY KEY,
  work_order_id integer,
  customer_code integer,
  customer_name text,
  title text,
  received_at timestamptz,
  due_at timestamptz,
  status_text text,
  quantity numeric,
  synced_at timestamptz,
  job_id uuid,
  last_delivery_no integer,
  last_delivery_at timestamptz
);
ALTER TABLE public.mart_sales_job_status_mat ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mart_sales_job_status_mat FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.mart_sales_job_status_mat TO service_role;
COMMENT ON TABLE public.mart_sales_job_status_mat IS
  'Stored part of mart_sales_job_status: BINA order columns (raw customer_name), job link and latest delivery, one row per non-QA bina_projection_work_orders row. Kept exact by row triggers (projection work orders / deliveries, jobs, bina_import_audit). rebuild_sales_job_status_store() recomputes all rows.';

CREATE INDEX IF NOT EXISTS mart_sales_job_status_mat_received ON public.mart_sales_job_status_mat (received_at DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS mart_sales_job_status_mat_customer ON public.mart_sales_job_status_mat (customer_code, received_at DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS mart_sales_job_status_mat_client_ref ON public.mart_sales_job_status_mat (('bina:'::text || customer_code::text));
CREATE INDEX IF NOT EXISTS mart_sales_job_status_mat_work_order ON public.mart_sales_job_status_mat (work_order_id);
CREATE INDEX IF NOT EXISTS mart_sales_job_status_mat_job ON public.mart_sales_job_status_mat (job_id) WHERE job_id IS NOT NULL;

-- Recompute the stored rows of the given orders (NULL = every order). Writes only rows whose values differ and
-- deletes orders that left the projection. Returns the number of rows written + deleted.
CREATE OR REPLACE FUNCTION public.apply_sales_job_status_store(p_bina_ids text[])
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS $$
DECLARE scope text; changed integer;
BEGIN
  IF p_bina_ids IS NOT NULL AND cardinality(p_bina_ids) = 0 THEN RETURN 0; END IF;
  scope := CASE WHEN p_bina_ids IS NULL THEN 'true' ELSE 'o.bina_id = ANY($1)' END;
  EXECUTE format($sql$
    WITH fresh AS MATERIALIZED (
      SELECT o.bina_id, o.work_order_id, o.customer_code, o.customer_name, o.title, o.received_at, o.due_at,
        o.status_text, o.quantity, o.synced_at, link.job_id,
        delivery.delivery_no AS last_delivery_no, delivery.delivered_at AS last_delivery_at
      FROM public.bina_projection_work_orders o
      -- Released job: the atomic release audit first, then a legacy job with the same number (as the view did).
      LEFT JOIN LATERAL (
        SELECT COALESCE(
          (SELECT a.job_id FROM public.bina_import_audit a
             JOIN public.jobs aj ON aj.id = a.job_id
            WHERE a.bina_id = o.bina_id AND a.job_id IS NOT NULL
            ORDER BY a.created_at DESC LIMIT 1),
          (SELECT j.id FROM public.jobs j
            WHERE j.job_number = o.work_order_id::text AND NOT j.is_test)
        ) AS job_id
      ) link ON true
      LEFT JOIN LATERAL (
        SELECT d.delivery_no, COALESCE(d.sent_at, d.delivery_at) AS delivered_at
          FROM public.bina_projection_deliveries d
         WHERE d.work_order_id = o.work_order_id
         ORDER BY d.delivery_at DESC NULLS LAST
         LIMIT 1
      ) delivery ON o.work_order_id IS NOT NULL
      WHERE o.bina_id !~~ 'QA-%%' AND %s
    ), removed AS (
      DELETE FROM public.mart_sales_job_status_mat m
      WHERE %s AND NOT EXISTS (SELECT 1 FROM fresh f WHERE f.bina_id = m.bina_id)
      RETURNING 1
    ), written AS (
      INSERT INTO public.mart_sales_job_status_mat AS m
      SELECT * FROM fresh
      ON CONFLICT (bina_id) DO UPDATE SET work_order_id = excluded.work_order_id, customer_code = excluded.customer_code,
        customer_name = excluded.customer_name, title = excluded.title, received_at = excluded.received_at,
        due_at = excluded.due_at, status_text = excluded.status_text, quantity = excluded.quantity,
        synced_at = excluded.synced_at, job_id = excluded.job_id, last_delivery_no = excluded.last_delivery_no,
        last_delivery_at = excluded.last_delivery_at
      WHERE (m.work_order_id, m.customer_code, m.customer_name, m.title, m.received_at, m.due_at, m.status_text,
             m.quantity, m.synced_at, m.job_id, m.last_delivery_no, m.last_delivery_at)
        IS DISTINCT FROM
            (excluded.work_order_id, excluded.customer_code, excluded.customer_name, excluded.title, excluded.received_at,
             excluded.due_at, excluded.status_text, excluded.quantity, excluded.synced_at, excluded.job_id,
             excluded.last_delivery_no, excluded.last_delivery_at)
      RETURNING 1
    )
    SELECT (SELECT count(*) FROM written) + (SELECT count(*) FROM removed)
  $sql$, scope, replace(scope, 'o.bina_id', 'm.bina_id'))
  INTO changed USING p_bina_ids;
  RETURN changed;
END $$;

-- Row triggers. Each recomputes only the orders the changed row can affect.
CREATE OR REPLACE FUNCTION public.sales_job_status_store_sync()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS $$
DECLARE ids text[] := ARRAY[]::text[]; numbers text[];
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    IF TG_TABLE_NAME = 'bina_projection_work_orders' THEN DELETE FROM public.mart_sales_job_status_mat WHERE true;
    ELSE PERFORM public.apply_sales_job_status_store(NULL); END IF;
    RETURN NULL;
  END IF;
  IF TG_TABLE_NAME = 'bina_projection_work_orders' THEN
    IF TG_OP <> 'DELETE' THEN ids := ids || NEW.bina_id; END IF;
    IF TG_OP <> 'INSERT' THEN ids := ids || OLD.bina_id; END IF;
  ELSIF TG_TABLE_NAME = 'bina_projection_deliveries' THEN
    SELECT COALESCE(array_agg(o.bina_id), ARRAY[]::text[]) INTO ids FROM public.bina_projection_work_orders o
    WHERE o.work_order_id IN (CASE WHEN TG_OP <> 'DELETE' THEN NEW.work_order_id END, CASE WHEN TG_OP <> 'INSERT' THEN OLD.work_order_id END);
  ELSIF TG_TABLE_NAME = 'bina_import_audit' THEN
    IF TG_OP <> 'DELETE' THEN ids := ids || NEW.bina_id; END IF;
    IF TG_OP <> 'INSERT' THEN ids := ids || OLD.bina_id; END IF;
  ELSIF TG_TABLE_NAME = 'jobs' THEN
    -- A job links an order by its number (job_number = work_order_id::text) or through a release audit row,
    -- and an order that linked this job must move on when it is deleted or renumbered.
    numbers := ARRAY[CASE WHEN TG_OP <> 'DELETE' THEN NEW.job_number END, CASE WHEN TG_OP <> 'INSERT' THEN OLD.job_number END];
    SELECT COALESCE(array_agg(DISTINCT x.bina_id), ARRAY[]::text[]) INTO ids FROM (
      SELECT o.bina_id FROM unnest(numbers) n(job_number)
      JOIN public.bina_projection_work_orders o
        ON n.job_number ~ '^-?[0-9]{1,9}$' AND o.work_order_id = n.job_number::bigint AND o.work_order_id::text = n.job_number
      UNION ALL
      SELECT m.bina_id FROM public.mart_sales_job_status_mat m
      WHERE m.job_id IN (CASE WHEN TG_OP <> 'DELETE' THEN NEW.id END, CASE WHEN TG_OP <> 'INSERT' THEN OLD.id END)
      UNION ALL
      SELECT a.bina_id FROM public.bina_import_audit a
      WHERE a.job_id IN (CASE WHEN TG_OP <> 'DELETE' THEN NEW.id END, CASE WHEN TG_OP <> 'INSERT' THEN OLD.id END)
    ) x;
  END IF;
  PERFORM public.apply_sales_job_status_store(ids);
  RETURN NULL;
END $$;

-- Hold writes to the sources until COMMIT, so nothing lands between building the rows and installing the
-- triggers (reads are not blocked).
LOCK TABLE public.bina_projection_work_orders, public.bina_projection_deliveries, public.jobs, public.bina_import_audit
  IN SHARE ROW EXCLUSIVE MODE;

DROP TRIGGER IF EXISTS sales_job_status_store_row ON public.bina_projection_work_orders;
DROP TRIGGER IF EXISTS sales_job_status_store_truncate ON public.bina_projection_work_orders;
DROP TRIGGER IF EXISTS sales_job_status_store_row ON public.bina_projection_deliveries;
DROP TRIGGER IF EXISTS sales_job_status_store_truncate ON public.bina_projection_deliveries;
DROP TRIGGER IF EXISTS sales_job_status_store_row ON public.bina_import_audit;
DROP TRIGGER IF EXISTS sales_job_status_store_row ON public.jobs;
CREATE TRIGGER sales_job_status_store_row AFTER INSERT OR UPDATE OR DELETE ON public.bina_projection_work_orders
  FOR EACH ROW EXECUTE FUNCTION public.sales_job_status_store_sync();
CREATE TRIGGER sales_job_status_store_truncate AFTER TRUNCATE ON public.bina_projection_work_orders
  FOR EACH STATEMENT EXECUTE FUNCTION public.sales_job_status_store_sync();
CREATE TRIGGER sales_job_status_store_row AFTER INSERT OR UPDATE OR DELETE ON public.bina_projection_deliveries
  FOR EACH ROW EXECUTE FUNCTION public.sales_job_status_store_sync();
CREATE TRIGGER sales_job_status_store_truncate AFTER TRUNCATE ON public.bina_projection_deliveries
  FOR EACH STATEMENT EXECUTE FUNCTION public.sales_job_status_store_sync();
CREATE TRIGGER sales_job_status_store_row AFTER INSERT OR UPDATE OR DELETE ON public.bina_import_audit
  FOR EACH ROW EXECUTE FUNCTION public.sales_job_status_store_sync();
CREATE TRIGGER sales_job_status_store_row AFTER INSERT OR DELETE OR UPDATE OF job_number, is_test ON public.jobs
  FOR EACH ROW EXECUTE FUNCTION public.sales_job_status_store_sync();

-- Fill (or repair) every row now.
SELECT public.apply_sales_job_status_store(NULL);

CREATE OR REPLACE FUNCTION public.rebuild_sales_job_status_store()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' SET statement_timeout TO '300s' SET work_mem TO '64MB' AS $$
DECLARE changed integer;
BEGIN
  changed := public.apply_sales_job_status_store(NULL);
  RETURN jsonb_build_object('rowsChanged', changed, 'rows', (SELECT count(*) FROM public.mart_sales_job_status_mat));
END $$;

REVOKE ALL ON FUNCTION public.apply_sales_job_status_store(text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sales_job_status_store_sync() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rebuild_sales_job_status_store() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rebuild_sales_job_status_store() TO service_role;

-- Same name, columns, order, types and rows. mart_sales_bina_orders' joins are inlined over the stored rows.
CREATE OR REPLACE VIEW public.mart_sales_job_status WITH (security_invoker = true) AS
WITH base AS (
  SELECT
    o.bina_id, o.work_order_id, o.customer_code, COALESCE(c.customer_name, o.customer_name) AS customer_name, o.title,
    o.received_at, o.due_at, o.status_text, o.quantity, i.customer_group, c.area,
    a.account_manager_name AS account_manager, a.sales_user_id AS account_manager_sales_user_id, o.synced_at,
    o.job_id,
    rel.release_at,
    prog.item_count,
    prog.planned_quantity,
    prog.completed_good,
    station.station_name AS floor_station,
    COALESCE(station.started, false) AS floor_started,
    o.last_delivery_no,
    o.last_delivery_at
  FROM public.mart_sales_job_status_mat o
  LEFT JOIN public.bina_sales_customer_cache c ON c.customer_code = o.customer_code
  LEFT JOIN public.bina_client_index i ON i.customer_code = o.customer_code
  LEFT JOIN public.sales_account_assignments a ON a.client_ref = ('bina:'::text || o.customer_code::text) AND a.valid_to IS NULL
  LEFT JOIN LATERAL (
    SELECT j.release_at FROM public.jobs j WHERE j.id = o.job_id AND o.job_id IS NOT NULL
  ) rel ON o.job_id IS NOT NULL
  LEFT JOIN LATERAL (
    SELECT count(*)::integer AS item_count,
           sum(i.planned_quantity)::numeric AS planned_quantity,
           sum(COALESCE(p.completed_good, 0))::numeric AS completed_good
      FROM public.job_items i
      LEFT JOIN public.job_item_progress p ON p.job_item_id = i.id
     WHERE i.job_id = o.job_id AND i.is_active AND o.job_id IS NOT NULL
  ) prog ON o.job_id IS NOT NULL
  -- Current station: an open worker session, else the furthest step that reported, else the first step.
  -- "o.job_id IS NOT NULL" inside each lateral is a one-time gate: orders without a job (most of them) skip the
  -- probes entirely; the ON clause already gives them NULLs, as before.
  LEFT JOIN LATERAL (
    SELECT st.name AS station_name, (x.rank < 3) AS started
      FROM (
        SELECT s.station_id, 1 AS rank, extract(epoch FROM s.started_at) AS ord
          FROM public.sessions s
          JOIN public.job_items i ON i.id = s.job_item_id
         WHERE i.job_id = o.job_id AND s.status = 'active'
           AND s.ended_at IS NULL AND s.forced_closed_at IS NULL
        UNION ALL
        SELECT js.station_id, 2, js.position
          FROM public.job_item_steps js
          JOIN public.job_items i ON i.id = js.job_item_id AND i.is_active
          JOIN public.wip_balances w ON w.job_item_step_id = js.id
         WHERE i.job_id = o.job_id AND (w.good_reported + w.scrap_reported) > 0
        UNION ALL
        SELECT js.station_id, 3, -js.position
          FROM public.job_item_steps js
          JOIN public.job_items i ON i.id = js.job_item_id AND i.is_active
         WHERE i.job_id = o.job_id
      ) x
      JOIN public.stations st ON st.id = x.station_id
     WHERE o.job_id IS NOT NULL
     ORDER BY x.rank, x.ord DESC
     LIMIT 1
  ) station ON o.job_id IS NOT NULL
), staged AS (
  SELECT b.*,
    CASE
      WHEN COALESCE(b.status_text, '') ~* '(בוטל|בוטלה|cancel)' THEN 'cancelled'
      WHEN COALESCE(b.status_text, '') ~* '(נשלח|נשלחה|shipped|sent)' THEN 'shipped'
      WHEN b.job_id IS NOT NULL AND NOT public.job_is_released(b.release_at) THEN 'scheduled'
      WHEN b.job_id IS NOT NULL AND COALESCE(b.planned_quantity, 0) > 0
           AND COALESCE(b.completed_good, 0) >= b.planned_quantity THEN 'completed'
      WHEN b.job_id IS NOT NULL AND b.floor_started THEN 'in_production'
      WHEN b.last_delivery_no IS NOT NULL THEN 'shipped'
      WHEN b.job_id IS NOT NULL THEN 'released'
      ELSE 'not_released'
    END AS floor_state,
    (b.due_at AT TIME ZONE 'Asia/Jerusalem')::date AS due_date,
    (now() AT TIME ZONE 'Asia/Jerusalem')::date AS today_local
  FROM base b
)
SELECT
  s.bina_id, s.work_order_id, s.customer_code, s.customer_name, s.title,
  s.received_at, s.due_at, s.due_date, s.status_text, s.quantity,
  s.customer_group, s.area, s.account_manager, s.account_manager_sales_user_id, s.synced_at,
  s.job_id AS gestelit_job_id,
  s.floor_state,
  s.floor_station,
  s.planned_quantity,
  s.completed_good,
  s.last_delivery_no,
  s.last_delivery_at,
  open_flag.is_open,
  (open_flag.is_open AND s.due_date IS NOT NULL AND s.due_date < s.today_local) AS is_late,
  (open_flag.is_open AND s.due_date IS NOT NULL AND s.due_date = s.today_local) AS is_due_today,
  s.release_at
FROM staged s
CROSS JOIN LATERAL (
  SELECT (s.floor_state NOT IN ('shipped', 'cancelled')
    AND COALESCE(s.status_text, '') !~* '(נשלח|נשלחה|בוטל|בוטלה|הושלם|הושלמה|סגור|סגורה|shipped|sent|complete|cancel)') AS is_open
) open_flag;

REVOKE ALL ON public.mart_sales_job_status FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.mart_sales_job_status TO service_role;
COMMENT ON VIEW public.mart_sales_job_status IS
  'Sales job lookup: BINA production orders of assigned customers with floor state (not_released/scheduled/released/in_production/completed/shipped/cancelled), release date, current station, good vs planned and due flags. Scope by account_manager_sales_user_id in every caller. Reads the stored order rows (mart_sales_job_status_mat); floor state and assignments are live.';

ANALYZE public.mart_sales_job_status_mat;
COMMIT;
NOTIFY pgrst, 'reload schema';
