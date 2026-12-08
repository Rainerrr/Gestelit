-- Sales "where is the job" view (plan 1.2, S1/N2).
-- One row per BINA production order of an assigned customer, with the floor state
-- from released Gestelit jobs. BINA stays read-only; nothing is sent to customers.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '60s';

-- Release audit is keyed by BINA id; the view looks it up per order.
CREATE INDEX IF NOT EXISTS idx_bina_import_audit_bina_id
  ON public.bina_import_audit (bina_id, created_at DESC) WHERE job_id IS NOT NULL;

CREATE OR REPLACE VIEW public.mart_sales_job_status AS
WITH base AS (
  SELECT
    o.bina_id, o.work_order_id, o.customer_code, o.customer_name, o.title,
    o.received_at, o.due_at, o.status_text, o.quantity, o.customer_group, o.area,
    o.account_manager, o.account_manager_sales_user_id, o.synced_at,
    link.job_id,
    prog.item_count,
    prog.planned_quantity,
    prog.completed_good,
    station.station_name AS floor_station,
    COALESCE(station.started, false) AS floor_started,
    delivery.delivery_no AS last_delivery_no,
    delivery.delivered_at AS last_delivery_at
  FROM public.mart_sales_bina_orders o
  -- Released job: the atomic release audit first, then a legacy job with the same number.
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
    SELECT count(*)::integer AS item_count,
           sum(i.planned_quantity)::numeric AS planned_quantity,
           sum(COALESCE(p.completed_good, 0))::numeric AS completed_good
      FROM public.job_items i
      LEFT JOIN public.job_item_progress p ON p.job_item_id = i.id
     WHERE i.job_id = link.job_id AND i.is_active
  ) prog ON link.job_id IS NOT NULL
  -- Current station: an open worker session, else the furthest step that reported, else the first step.
  LEFT JOIN LATERAL (
    SELECT st.name AS station_name, (x.rank < 3) AS started
      FROM (
        SELECT s.station_id, 1 AS rank, extract(epoch FROM s.started_at) AS ord
          FROM public.sessions s
          JOIN public.job_items i ON i.id = s.job_item_id
         WHERE i.job_id = link.job_id AND s.status = 'active'
           AND s.ended_at IS NULL AND s.forced_closed_at IS NULL
        UNION ALL
        SELECT js.station_id, 2, js.position
          FROM public.job_item_steps js
          JOIN public.job_items i ON i.id = js.job_item_id AND i.is_active
          JOIN public.wip_balances w ON w.job_item_step_id = js.id
         WHERE i.job_id = link.job_id AND (w.good_reported + w.scrap_reported) > 0
        UNION ALL
        SELECT js.station_id, 3, -js.position
          FROM public.job_item_steps js
          JOIN public.job_items i ON i.id = js.job_item_id AND i.is_active
         WHERE i.job_id = link.job_id
      ) x
      JOIN public.stations st ON st.id = x.station_id
     ORDER BY x.rank, x.ord DESC
     LIMIT 1
  ) station ON link.job_id IS NOT NULL
  LEFT JOIN LATERAL (
    SELECT d.delivery_no, COALESCE(d.sent_at, d.delivery_at) AS delivered_at
      FROM public.bina_projection_deliveries d
     WHERE d.work_order_id = o.work_order_id
     ORDER BY d.delivery_at DESC NULLS LAST
     LIMIT 1
  ) delivery ON o.work_order_id IS NOT NULL
), staged AS (
  SELECT b.*,
    CASE
      WHEN COALESCE(b.status_text, '') ~* '(בוטל|בוטלה|cancel)' THEN 'cancelled'
      WHEN COALESCE(b.status_text, '') ~* '(נשלח|נשלחה|shipped|sent)' THEN 'shipped'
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
  (open_flag.is_open AND s.due_date IS NOT NULL AND s.due_date = s.today_local) AS is_due_today
FROM staged s
CROSS JOIN LATERAL (
  SELECT (s.floor_state NOT IN ('shipped', 'cancelled')
    AND COALESCE(s.status_text, '') !~* '(נשלח|נשלחה|בוטל|בוטלה|הושלם|הושלמה|סגור|סגורה|shipped|sent|complete|cancel)') AS is_open
) open_flag;

REVOKE ALL ON public.mart_sales_job_status FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.mart_sales_job_status TO service_role;
COMMENT ON VIEW public.mart_sales_job_status IS
  'Sales job lookup: BINA production orders of assigned customers with floor state (not_released/released/in_production/completed/shipped/cancelled), current station, good vs planned and due flags. Scope by account_manager_sales_user_id in every caller.';

-- The sales AI dataset sales_orders now reads the job status view (same rows, more columns).
CREATE OR REPLACE FUNCTION public.ai_query_sales_business(plan jsonb, viewer_id uuid, requested_scope text DEFAULT 'personal')
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = pg_catalog, public
SET statement_timeout = '5s'
SET lock_timeout = '500ms'
AS $$
DECLARE
  dataset text := plan->>'dataset';
  view_name text;
  scope_sql text;
  allowed text[];
  numeric_fields text[];
  cols text[] := ARRAY[]::text[];
  groups text[] := ARRAY[]::text[];
  outputs text[] := ARRAY[]::text[];
  selects text[] := ARRAY[]::text[];
  predicates text[] := ARRAY[]::text[];
  item jsonb;
  field text;
  operation text;
  operator_sql text;
  direction text;
  query_sql text;
  selected_sql text;
  grouping_sql text := '';
  ordering_sql text := '';
  where_sql text := '';
  n integer := 0;
  row_limit integer := 100;
  result jsonb;
BEGIN
  IF jsonb_typeof(plan) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(plan) k WHERE k <> ALL(ARRAY['dataset','columns','groupBy','measures','filters','orderBy','limit'])) THEN RAISE EXCEPTION 'AI_QUERY_PLAN_INVALID'; END IF;
  IF NOT public.sales_user_has_scope(viewer_id, 'sales_ai_query') THEN RAISE EXCEPTION 'AI_QUERY_SCOPE_FORBIDDEN'; END IF;
  IF requested_scope = 'team' THEN
    IF NOT public.sales_user_has_scope(viewer_id, 'sales_team_view') THEN RAISE EXCEPTION 'AI_QUERY_SCOPE_FORBIDDEN'; END IF;
    scope_sql := 'true';
  ELSIF requested_scope = 'personal' AND public.sales_user_has_scope(viewer_id, 'sales_personal_view') THEN scope_sql := format('sales_user_id = %L::uuid', viewer_id);
  ELSE RAISE EXCEPTION 'AI_QUERY_SCOPE_FORBIDDEN'; END IF;
  IF dataset NOT IN ('sales_orders','sales_invoices','sales_customers') OR dataset IS NULL THEN RAISE EXCEPTION 'AI_QUERY_SCOPE_FORBIDDEN'; END IF;
  IF requested_scope='personal' THEN scope_sql := format('account_manager_sales_user_id = %L::uuid',viewer_id); END IF;
  CASE dataset
  WHEN 'sales_orders' THEN
    view_name := 'mart_sales_job_status';
    allowed := ARRAY['bina_id','work_order_id','customer_code','customer_name','title','received_at','due_at','status_text','quantity','customer_group','area','account_manager','synced_at','floor_state','floor_station','planned_quantity','completed_good','is_open','is_late','is_due_today','last_delivery_at'];
    numeric_fields := ARRAY['quantity','planned_quantity','completed_good'];
  WHEN 'sales_invoices' THEN
    view_name := 'mart_sales_bina_invoices';
    allowed := ARRAY['bina_id','invoice_no','work_year','customer_code','customer_name','invoice_at','due_at','total_amount','currency','customer_group','area','account_manager','synced_at'];
    numeric_fields := ARRAY['total_amount'];
  ELSE
    view_name := 'mart_sales_client_dormancy';
    allowed := ARRAY['client_ref','customer_code','customer_name','customer_group','area','account_manager','last_human_contact_at','days_since_last_human_contact','dormancy_bucket','next_action_date','contact_coverage_scope','data_freshness_at'];
    numeric_fields := ARRAY[]::text[];
  END CASE;
  FOREACH field IN ARRAY ARRAY['columns','groupBy','measures','filters'] LOOP
    IF plan ? field AND (jsonb_typeof(plan->field) <> 'array' OR jsonb_array_length(plan->field) > CASE WHEN field = 'measures' THEN 4 ELSE 8 END) THEN RAISE EXCEPTION 'AI_QUERY_PLAN_INVALID'; END IF;
  END LOOP;
  IF plan ? 'columns' AND plan ? 'measures' OR plan ? 'groupBy' AND NOT plan ? 'measures' THEN RAISE EXCEPTION 'AI_QUERY_PLAN_INVALID'; END IF;
  IF plan ? 'columns' THEN
    FOR item IN SELECT * FROM jsonb_array_elements(plan->'columns') LOOP
      field := item#>>'{}'; IF jsonb_typeof(item) <> 'string' OR field <> ALL(allowed) THEN RAISE EXCEPTION 'AI_QUERY_PLAN_INVALID'; END IF;
      cols := array_append(cols, field);
    END LOOP;
  ELSE cols := allowed;
  END IF;
  FOR item IN SELECT * FROM jsonb_array_elements(COALESCE(plan->'groupBy', '[]')) LOOP
    field := item#>>'{}'; IF jsonb_typeof(item) <> 'string' OR field <> ALL(allowed) THEN RAISE EXCEPTION 'AI_QUERY_PLAN_INVALID'; END IF;
    groups := array_append(groups, field);
  END LOOP;
  IF plan ? 'measures' THEN
    IF jsonb_array_length(plan->'measures') = 0 THEN RAISE EXCEPTION 'AI_QUERY_PLAN_INVALID'; END IF;
    FOREACH field IN ARRAY groups LOOP selects := array_append(selects, format('%I', field)); END LOOP;
    outputs := groups;
    FOR item IN SELECT * FROM jsonb_array_elements(plan->'measures') LOOP
      IF jsonb_typeof(item) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(item) k WHERE k <> ALL(ARRAY['op','column'])) THEN RAISE EXCEPTION 'AI_QUERY_PLAN_INVALID'; END IF;
      operation := item->>'op'; field := item->>'column';
      IF operation = 'count' AND NOT item ? 'column' THEN selected_sql := 'count(*)';
      ELSIF operation = ANY(ARRAY['sum','avg','min','max']) AND field = ANY(numeric_fields) THEN
        IF dataset='sales_invoices' AND NOT ARRAY['currency'] <@ groups THEN RAISE EXCEPTION 'AI_QUERY_CURRENCY_SCOPE_REQUIRED'; END IF;
        selected_sql := format('%s(%I)', operation, field);
      ELSE RAISE EXCEPTION 'AI_QUERY_PLAN_INVALID'; END IF;
      selects := array_append(selects, format('%s AS %I', selected_sql, 'm' || n)); outputs := array_append(outputs, 'm' || n); n := n+1;
    END LOOP;
    IF cardinality(groups)>0 THEN SELECT ' GROUP BY ' || string_agg(format('%I',g), ',') INTO grouping_sql FROM unnest(groups) g; END IF;
  ELSE
    IF cardinality(cols)=0 THEN RAISE EXCEPTION 'AI_QUERY_PLAN_INVALID'; END IF;
    FOREACH field IN ARRAY cols LOOP selects := array_append(selects, format('%I', field)); END LOOP;
    outputs := cols;
  END IF;
  FOR item IN SELECT * FROM jsonb_array_elements(COALESCE(plan->'filters', '[]')) LOOP
    IF jsonb_typeof(item) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(item) k WHERE k <> ALL(ARRAY['column','op','value'])) THEN RAISE EXCEPTION 'AI_QUERY_PLAN_INVALID'; END IF;
    field := item->>'column'; operation := item->>'op';
    IF field IS NULL OR field <> ALL(allowed) THEN RAISE EXCEPTION 'AI_QUERY_PLAN_INVALID'; END IF;
    IF operation = 'is_null' AND NOT item ? 'value' THEN predicates := array_append(predicates, format('%I IS NULL', field));
    ELSE
      IF jsonb_typeof(item->'value') IS NULL OR jsonb_typeof(item->'value') <> ALL(ARRAY['string','number','boolean']) OR length(item->>'value')>300 THEN RAISE EXCEPTION 'AI_QUERY_PLAN_INVALID'; END IF;
      IF operation = 'contains' THEN predicates := array_append(predicates, format('strpos(%I::text,%L)>0', field,item->>'value'));
      ELSE
        operator_sql := CASE operation WHEN 'eq' THEN '=' WHEN 'neq' THEN '<>' WHEN 'gt' THEN '>' WHEN 'gte' THEN '>=' WHEN 'lt' THEN '<' WHEN 'lte' THEN '<=' ELSE NULL END;
        IF operator_sql IS NULL THEN RAISE EXCEPTION 'AI_QUERY_PLAN_INVALID'; END IF;
        predicates := array_append(predicates,format('%I %s %L',field,operator_sql,item->>'value'));
      END IF;
    END IF;
  END LOOP;
  where_sql := ' WHERE (' || scope_sql || ')';
  IF cardinality(predicates)>0 THEN where_sql := where_sql || ' AND ' || array_to_string(predicates, ' AND '); END IF;
  IF plan ? 'limit' THEN
    IF jsonb_typeof(plan->'limit') <> 'number' OR (plan->>'limit') !~ '^[0-9]{1,3}$' THEN RAISE EXCEPTION 'AI_QUERY_PLAN_INVALID'; END IF;
    row_limit := (plan->>'limit')::integer;
    IF row_limit<1 OR row_limit>200 THEN RAISE EXCEPTION 'AI_QUERY_PLAN_INVALID'; END IF;
  END IF;
  IF plan ? 'orderBy' THEN
    item := plan->'orderBy'; field := item->>'column'; direction := item->>'direction';
    IF jsonb_typeof(item) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(item) k WHERE k <> ALL(ARRAY['column','direction'])) OR field IS NULL OR field <> ALL(outputs) OR direction IS NULL OR direction <> ALL(ARRAY['asc','desc']) THEN RAISE EXCEPTION 'AI_QUERY_PLAN_INVALID'; END IF;
    ordering_sql := format(' ORDER BY %I %s NULLS LAST',field,direction);
  END IF;
  -- Stable bounded source sample; never present as full-company totals.
  query_sql := format('WITH source AS MATERIALIZED (SELECT *, %I AS observed_at FROM public.%I%s ORDER BY %I DESC NULLS LAST LIMIT 20001), bounded AS MATERIALIZED (SELECT * FROM source LIMIT 20000), result AS (SELECT %s FROM bounded%s%s LIMIT %s) SELECT jsonb_build_object(''rows'',COALESCE((SELECT jsonb_agg(to_jsonb(r)) FROM (SELECT * FROM result LIMIT %s) r),''[]''::jsonb),''scannedRows'',(SELECT count(*) FROM bounded),''sourceTruncated'',(SELECT count(*)>20000 FROM source),''outputTruncated'',(SELECT count(*)>%s FROM result),''freshness'',(SELECT min(observed_at) FROM bounded),''latestSync'',(SELECT max(observed_at) FROM bounded))', CASE WHEN dataset='sales_customers' THEN 'data_freshness_at' ELSE 'synced_at' END,view_name,where_sql,CASE WHEN dataset='sales_customers' THEN 'data_freshness_at' ELSE 'synced_at' END,array_to_string(selects,','),grouping_sql,ordering_sql,row_limit+1,row_limit,row_limit);
  EXECUTE query_sql INTO result;
  RETURN result || jsonb_build_object('source',view_name,'coverage','assigned_customer_scope','limit',row_limit);
END;
$$;
REVOKE ALL ON FUNCTION public.ai_query_sales_business(jsonb, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_query_sales_business(jsonb, uuid, text) TO service_role;
COMMENT ON FUNCTION public.ai_query_sales_business(jsonb, uuid, text) IS 'Scoped sales AI query compiler. DB rechecks current sales_ai_query + personal/team permission and injects mandatory personal sales_user_id predicate before model filters. sales_orders reads mart_sales_job_status (adds floor state and due flags).';
COMMIT;
NOTIFY pgrst, 'reload schema';
