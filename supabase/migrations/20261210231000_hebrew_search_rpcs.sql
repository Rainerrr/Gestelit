-- Hebrew-tolerant search in the RPCs behind user-facing searches (key rule: public.he_search_key).
-- Each function below is the LIVE definition (pg_get_functiondef on a fresh migcheck database) with only its
-- search predicate changed; CREATE OR REPLACE keeps the existing grants, owners and comments.
--  * ai_query_analytics / ai_query_sales_analytics / ai_query_sales_business: new filter operator
--    'he_contains' (plain strpos OR tolerant key). The model never sends it: the app retries a plan whose
--    'contains' filters matched nothing (lib/ai/query/he-retry.ts), so exact matches and totals never change.
--  * get_procurement_analysis / get_procurement_data_check / get_landed_costs, get_sales_dashboard_summary,
--    get_filtered_bina_sales_total: these feed totals, so the tolerant key is a FALLBACK used only when the plain
--    search matches nothing in the source (a name stored differently is still found; exact totals never move).
--  * search_sales_client_activity (similar-client check): tolerant-key matches rank after plain ILIKE matches
--    and before trigram-similarity-only matches.
BEGIN; SET LOCAL lock_timeout='3s';

CREATE OR REPLACE FUNCTION public.ai_query_analytics(plan jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
 SET statement_timeout TO '5s'
 SET lock_timeout TO '500ms'
AS $function$
DECLARE
  dataset text := plan->>'dataset';
  view_name text;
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
  source_projection text;
  required_fields text[] := ARRAY[]::text[];
  grouping_sql text := '';
  ordering_sql text := '';
  where_sql text := '';
  n integer := 0;
  row_limit integer := 100;
  result jsonb;
BEGIN
  IF jsonb_typeof(plan) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(plan) k WHERE k <> ALL(ARRAY['dataset','columns','groupBy','measures','filters','orderBy','limit'])) THEN RAISE EXCEPTION 'AI_QUERY_PLAN_INVALID'; END IF;
  CASE dataset
    WHEN 'work_orders' THEN view_name := 'mart_bina_work_order_status'; allowed := ARRAY['work_order_id','customer_name','customer_code','title','status_text','bina_quantity','created_at','received_at','due_at','synced_at','link_status','gestelit_planned_quantity','gestelit_completed_good']; numeric_fields := ARRAY['bina_quantity','gestelit_planned_quantity','gestelit_completed_good'];
    WHEN 'purchasing' THEN view_name := 'mart_bina_purchase_flow'; allowed := ARRAY['flow_type','document_no','work_order_id','supplier_code','supplier_name','item_code','item_name','quantity','remaining_quantity','currency','document_at','synced_at']; numeric_fields := ARRAY['quantity','remaining_quantity'];
    WHEN 'deliveries' THEN view_name := 'mart_bina_delivery_status'; allowed := ARRAY['delivery_no','customer_name','customer_code','delivery_at','sent_at','work_order_id','invoice_no','delivery_state','synced_at']; numeric_fields := ARRAY[]::text[];
    WHEN 'finance' THEN view_name := 'mart_bina_finance_transactions'; allowed := ARRAY['kind','finance_direction','party_type','document_no','party_name','document_at','due_at','total_amount','open_amount','currency','paid_status','balance_confidence','related_work_order_id','synced_at']; numeric_fields := ARRAY['total_amount','open_amount'];
    ELSE RAISE EXCEPTION 'AI_QUERY_PLAN_INVALID';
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
        IF dataset = 'finance' AND NOT ARRAY['currency','kind','balance_confidence'] <@ groups THEN RAISE EXCEPTION 'AI_QUERY_CURRENCY_SCOPE_REQUIRED'; END IF;
        selected_sql := format('%s(%I)', operation, field);
      ELSE RAISE EXCEPTION 'AI_QUERY_PLAN_INVALID'; END IF;
      IF field IS NOT NULL THEN required_fields := array_append(required_fields, field); END IF;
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
      ELSIF operation = 'he_contains' THEN predicates := array_append(predicates, format('(strpos(%I::text,%L)>0 OR (length(%L)>=3 AND strpos(public.he_search_key(%I::text),%L)>0))', field, item->>'value', public.he_search_key(item->>'value'), field, public.he_search_key(item->>'value')));
      ELSE
        operator_sql := CASE operation WHEN 'eq' THEN '=' WHEN 'neq' THEN '<>' WHEN 'gt' THEN '>' WHEN 'gte' THEN '>=' WHEN 'lt' THEN '<' WHEN 'lte' THEN '<=' ELSE NULL END;
        IF operator_sql IS NULL THEN RAISE EXCEPTION 'AI_QUERY_PLAN_INVALID'; END IF;
        predicates := array_append(predicates,format('%I %s %L',field,operator_sql,item->>'value'));
      END IF;
    END IF;
  END LOOP;
  IF cardinality(predicates)>0 THEN where_sql := ' WHERE ' || array_to_string(predicates, ' AND '); END IF;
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
  -- Only fields required by the selected expressions plus the freshness field
  -- enter the bounded materialization. PostgreSQL can prune unused mart joins.
  -- The source cap is a sample, never a company-wide or ranked full-cache total.
  required_fields := required_fields || CASE WHEN plan ? 'measures' THEN groups ELSE cols END;
  required_fields := array_append(required_fields, 'synced_at');
  SELECT string_agg(format('%I', f), ',') INTO source_projection
  FROM (SELECT DISTINCT unnest(required_fields) AS f) projected;
  query_sql := format('WITH source AS MATERIALIZED (SELECT %s FROM public.%I%s LIMIT 20001), bounded AS MATERIALIZED (SELECT * FROM source LIMIT 20000), result AS (SELECT %s FROM bounded%s%s LIMIT %s) SELECT jsonb_build_object(''rows'',COALESCE((SELECT jsonb_agg(to_jsonb(r)) FROM (SELECT * FROM result LIMIT %s) r),''[]''::jsonb),''scannedRows'',(SELECT count(*) FROM bounded),''sourceTruncated'',(SELECT count(*)>20000 FROM source),''outputTruncated'',(SELECT count(*)>%s FROM result),''freshness'',(SELECT min(synced_at) FROM bounded),''latestSync'',(SELECT max(synced_at) FROM bounded))', source_projection,view_name,where_sql,array_to_string(selects,','),grouping_sql,ordering_sql,row_limit+1,row_limit,row_limit);
  EXECUTE query_sql INTO result;
  RETURN result || jsonb_build_object('source',view_name,'coverage','synced_cache_only','limit',row_limit,'sourceSampling','unranked_bounded_sample');
END;
$function$;

CREATE OR REPLACE FUNCTION public.ai_query_sales_analytics(plan jsonb, viewer_id uuid, requested_scope text DEFAULT 'personal'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
 SET statement_timeout TO '5s'
 SET lock_timeout TO '500ms'
AS $function$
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
  source_projection text;
  required_fields text[] := ARRAY[]::text[];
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
  IF dataset <> 'sales_activity' OR dataset IS NULL THEN RAISE EXCEPTION 'AI_QUERY_SCOPE_FORBIDDEN'; END IF;
  view_name := 'mart_sales_activity_scoped';
  allowed := ARRAY['id','event_type','event_at','salesperson','customer_name','customer_code','raw_note','ai_summary','ai_next_action','next_action_date','estimated_revenue','actual_revenue','currency','status','customer_group','area','account_manager','dormancy_bucket','coverage_scope','is_complete_contact_history','updated_at'];
  numeric_fields := ARRAY['estimated_revenue','actual_revenue'];
  FOREACH field IN ARRAY ARRAY['columns','groupBy','measures','filters'] LOOP
    IF plan ? field AND (jsonb_typeof(plan->field) <> 'array' OR jsonb_array_length(plan->field) > CASE WHEN field = 'measures' THEN 4 ELSE 8 END) THEN RAISE EXCEPTION 'AI_QUERY_PLAN_INVALID'; END IF;
  END LOOP;
  IF plan ? 'columns' AND plan ? 'measures' OR plan ? 'groupBy' AND NOT plan ? 'measures' THEN RAISE EXCEPTION 'AI_QUERY_PLAN_INVALID'; END IF;
  IF plan ? 'columns' THEN
    FOR item IN SELECT * FROM jsonb_array_elements(plan->'columns') LOOP
      field := item#>>'{}'; IF jsonb_typeof(item) <> 'string' OR field <> ALL(allowed) THEN RAISE EXCEPTION 'AI_QUERY_PLAN_INVALID'; END IF;
      cols := array_append(cols, field);
    END LOOP;
  ELSE cols := ARRAY['id','event_at','customer_name','raw_note','ai_next_action','next_action_date','status','updated_at'];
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
        IF NOT ARRAY['currency'] <@ groups THEN RAISE EXCEPTION 'AI_QUERY_CURRENCY_SCOPE_REQUIRED'; END IF;
        selected_sql := format('%s(%I)', operation, field);
      ELSE RAISE EXCEPTION 'AI_QUERY_PLAN_INVALID'; END IF;
      IF field IS NOT NULL THEN required_fields := array_append(required_fields, field); END IF;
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
    required_fields := array_append(required_fields, field);
    IF field IS NULL OR field <> ALL(allowed) THEN RAISE EXCEPTION 'AI_QUERY_PLAN_INVALID'; END IF;
    IF operation = 'is_null' AND NOT item ? 'value' THEN predicates := array_append(predicates, format('%I IS NULL', field));
    ELSE
      IF jsonb_typeof(item->'value') IS NULL OR jsonb_typeof(item->'value') <> ALL(ARRAY['string','number','boolean']) OR length(item->>'value')>300 THEN RAISE EXCEPTION 'AI_QUERY_PLAN_INVALID'; END IF;
      IF operation = 'contains' THEN predicates := array_append(predicates, format('strpos(%I::text,%L)>0', field,item->>'value'));
      ELSIF operation = 'he_contains' THEN predicates := array_append(predicates, format('(strpos(%I::text,%L)>0 OR (length(%L)>=3 AND strpos(public.he_search_key(%I::text),%L)>0))', field, item->>'value', public.he_search_key(item->>'value'), field, public.he_search_key(item->>'value')));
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
  -- Project only the selected fields and preserve mandatory authorization
  -- predicates before the source cap. No ordering of the source sample is implied.
  required_fields := required_fields || CASE WHEN plan ? 'measures' THEN groups ELSE cols END;
  required_fields := array_append(required_fields, 'updated_at');
  -- Native activity questions must not compute the entire customer-profile and
  -- dormancy graph. Scope is still injected from the authenticated server user.
  IF NOT required_fields && ARRAY['customer_group','area','account_manager','dormancy_bucket'] THEN
    view_name := 'mart_sales_activity_core';
  END IF;
  SELECT string_agg(format('%I', f), ',') INTO source_projection
  FROM (SELECT DISTINCT unnest(required_fields) AS f) projected;
  query_sql := format('WITH source AS MATERIALIZED (SELECT %s FROM public.%I%s LIMIT 20001), bounded AS MATERIALIZED (SELECT * FROM source LIMIT 20000), result AS (SELECT %s FROM bounded%s%s LIMIT %s) SELECT jsonb_build_object(''rows'',COALESCE((SELECT jsonb_agg(to_jsonb(r)) FROM (SELECT * FROM result LIMIT %s) r),''[]''::jsonb),''scannedRows'',(SELECT count(*) FROM bounded),''sourceTruncated'',(SELECT count(*)>20000 FROM source),''outputTruncated'',(SELECT count(*)>%s FROM result),''freshness'',(SELECT min(updated_at) FROM bounded),''latestSync'',(SELECT max(updated_at) FROM bounded))', source_projection,view_name,where_sql,array_to_string(selects,','),grouping_sql,ordering_sql,row_limit+1,row_limit,row_limit);
  EXECUTE query_sql INTO result;
  RETURN result || jsonb_build_object('source','mart_sales_activity_scoped','executionView',view_name,'coverage','gestelit_activity_only','limit',row_limit,'sourceSampling','unranked_bounded_sample');
END;
$function$;

CREATE OR REPLACE FUNCTION public.ai_query_sales_business(plan jsonb, viewer_id uuid, requested_scope text DEFAULT 'personal'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
 SET statement_timeout TO '5s'
 SET lock_timeout TO '500ms'
AS $function$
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
      ELSIF operation = 'he_contains' THEN predicates := array_append(predicates, format('(strpos(%I::text,%L)>0 OR (length(%L)>=3 AND strpos(public.he_search_key(%I::text),%L)>0))', field, item->>'value', public.he_search_key(item->>'value'), field, public.he_search_key(item->>'value')));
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
$function$;

CREATE OR REPLACE FUNCTION public.get_procurement_analysis(date_from date, date_to date, search_text text DEFAULT ''::text, filter_supplier_code integer DEFAULT NULL::integer, filter_supplier_role text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
 SET statement_timeout TO '15s'
AS $function$
WITH matched AS MATERIALIZED (
 SELECT l.*,r.role AS supplier_role,r.origin_region
 FROM public.mart_procurement_invoice_lines l
 LEFT JOIN public.supplier_roles r ON r.supplier_code=l.supplier_code
 WHERE l.invoice_at>=date_from AND l.invoice_at<date_to+1
 AND date_from<=date_to AND date_to-date_from<=3660
 AND (COALESCE(search_text,'')='' OR strpos(lower(COALESCE(l.item_code,'')||' '||COALESCE(l.item_name,'')||' '||COALESCE(l.supplier_name,'')),lower(search_text))>0
      -- Hebrew-tolerant fallback: only when no line in the range matches the plain search.
      OR (public.he_key_contains(COALESCE(l.item_code,'')||'|'||COALESCE(l.item_name,'')||'|'||COALESCE(l.supplier_name,''),search_text)
          AND NOT EXISTS (SELECT 1 FROM public.mart_procurement_invoice_lines x
            WHERE x.invoice_at>=date_from AND x.invoice_at<date_to+1
            AND (filter_supplier_code IS NULL OR x.supplier_code=filter_supplier_code)
            AND strpos(lower(COALESCE(x.item_code,'')||' '||COALESCE(x.item_name,'')||' '||COALESCE(x.supplier_name,'')),lower(search_text))>0)))
 AND (filter_supplier_code IS NULL OR l.supplier_code=filter_supplier_code)
 AND (filter_supplier_role IS NULL
      OR (filter_supplier_role='unassigned' AND r.role IS NULL)
      OR r.role=filter_supplier_role)
), source AS MATERIALIZED (
 -- BINA mixes instruction lines into the invoice-detail table. Keep every
 -- coded item, quantity, price or amount; exclude only blank-code or underscore-placeholder zero-value
 -- annotations from purchasing calculations. Raw BINA copies are untouched.
 SELECT * FROM matched
 WHERE NULLIF(NULLIF(btrim(item_code),''),'_') IS NOT NULL
    OR COALESCE(quantity,0)<>0 OR COALESCE(unit_price,0)<>0 OR COALESCE(line_amount,0)<>0
), grouped AS (
 SELECT quarter,item_code,item_name,unit,currency,supplier_code,max(supplier_name) supplier_name,max(supplier_role) supplier_role,
 count(*) line_count,count(DISTINCT (invoice_no,work_year,supplier_code)) invoice_count,sum(quantity) quantity,sum(line_amount) line_amount,
 min(unit_price) FILTER(WHERE quantity>0 AND unit_price>0) min_unit_price,
 max(unit_price) FILTER(WHERE quantity>0 AND unit_price>0) max_unit_price,
 sum(unit_price*quantity) FILTER(WHERE quantity>0 AND unit_price>0)/nullif(sum(quantity) FILTER(WHERE quantity>0 AND unit_price>0),0) weighted_unit_price,
 min(synced_at) oldest_sync
 FROM source GROUP BY quarter,item_code,item_name,unit,currency,supplier_code
), items AS (
 SELECT item_code,item_name,unit,currency,
 count(DISTINCT (invoice_no,work_year,supplier_code)) invoice_count,count(*) line_count,
 sum(quantity) quantity,sum(line_amount) line_amount,count(DISTINCT supplier_code) supplier_count,
 count(*) FILTER(WHERE quantity IS NULL) unknown_quantity_lines,
 min(invoice_at)::date first_invoice_date,max(invoice_at)::date last_invoice_date
 FROM source GROUP BY item_code,item_name,unit,currency
), item_suppliers AS (
 SELECT item_code,item_name,unit,currency,supplier_code,max(supplier_name) supplier_name,max(supplier_role) supplier_role,
 count(DISTINCT (invoice_no,work_year,supplier_code)) invoice_count,count(*) line_count,
 sum(quantity) quantity,sum(line_amount) line_amount
 FROM source GROUP BY item_code,item_name,unit,currency,supplier_code
), suppliers AS (
 SELECT supplier_code,max(supplier_name) supplier_name,max(supplier_role) supplier_role,max(origin_region) origin_region,currency,
 count(DISTINCT (invoice_no,work_year)) invoice_count,count(*) line_count,sum(line_amount) line_amount
 FROM source GROUP BY supplier_code,currency
), forecast AS (
 SELECT item_code,item_name,unit,currency,sum(quantity) FILTER(WHERE quantity>0) purchased_quantity,
 sum(quantity) FILTER(WHERE quantity>0)*91.3125/nullif(date_to-date_from+1,0) quarterly_baseline,
 count(*) FILTER(WHERE quantity<0) return_lines,count(DISTINCT supplier_code) supplier_count
 FROM source GROUP BY item_code,item_name,unit,currency
)
SELECT jsonb_build_object('from',date_from,'to',date_to,'sourceRows',(SELECT count(*) FROM source),
 'invoiceCount',(SELECT count(DISTINCT (invoice_no,work_year,supplier_code)) FROM source),
 'grain','supplier_invoice_line','grainLabel','חשבונית ספק',
 'filters',jsonb_build_object('search',COALESCE(search_text,''),'searchKey',public.he_search_key(COALESCE(search_text,'')),'supplierCode',filter_supplier_code,'supplierRole',filter_supplier_role),
 'freshness',(SELECT min(synced_at) FROM source),'latestSync',(SELECT max(synced_at) FROM source),
 'quarters',COALESCE((SELECT jsonb_agg(to_jsonb(g)) FROM (SELECT * FROM grouped ORDER BY quarter DESC,(weighted_unit_price IS NULL),item_code,item_name,supplier_code LIMIT 1000) g),'[]'::jsonb),
 'quartersTruncated',(SELECT count(*)>1000 FROM grouped),
 'items',COALESCE((SELECT jsonb_agg(to_jsonb(i)) FROM (SELECT * FROM items ORDER BY line_amount DESC NULLS LAST,item_code,item_name LIMIT 500) i),'[]'::jsonb),
 'itemsTruncated',(SELECT count(*)>500 FROM items),
 'itemSuppliers',COALESCE((SELECT jsonb_agg(to_jsonb(s)) FROM (SELECT * FROM item_suppliers ORDER BY item_code,item_name,line_amount DESC NULLS LAST,supplier_code LIMIT 500) s),'[]'::jsonb),
 'itemSuppliersTruncated',(SELECT count(*)>500 FROM item_suppliers),
 'suppliers',COALESCE((SELECT jsonb_agg(to_jsonb(s)) FROM (SELECT * FROM suppliers ORDER BY line_amount DESC NULLS LAST LIMIT 500) s),'[]'::jsonb),
 'suppliersTruncated',(SELECT count(*)>500 FROM suppliers),
 'forecast',COALESCE((SELECT jsonb_agg(to_jsonb(f)) FROM (SELECT * FROM forecast ORDER BY purchased_quantity DESC NULLS LAST LIMIT 500) f),'[]'::jsonb),
 'forecastTruncated',(SELECT count(*)>500 FROM forecast),
 'coverage',jsonb_build_object('unknownUnitLines',(SELECT count(*) FROM source WHERE unit IS NULL),'unknownCurrencyLines',(SELECT count(*) FROM source WHERE currency='UNKNOWN'),
 'unknownQuantityLines',(SELECT count(*) FROM source WHERE quantity IS NULL),
 'unassignedRoleSuppliers',(SELECT count(DISTINCT supplier_code) FROM source WHERE supplier_role IS NULL),
 'matchedInvoiceLines',(SELECT count(*) FROM matched),
 'excludedNonFinancialLines',(SELECT count(*) FROM matched)-(SELECT count(*) FROM source),
 'excludedLineRule','blank_or_underscore_item_code_and_zero_or_missing_quantity_price_amount; retained_in_raw_source',
 'invoiceCountRule','distinct supplier invoice number + work year + supplier code; line_count counts invoice lines, not invoices',
 'source','supplier_invoice_lines_joined_by_invoice_year_supplier',
 'forecastMeaning','positive_purchase_quantity_per_day_times_91.3125_not_demand_or_order_recommendation',
 'comparisonRule','same_item_code_description_unit_currency_only; unknown unit/currency not comparable'));
$function$;

CREATE OR REPLACE FUNCTION public.get_procurement_data_check(date_from date, date_to date, search_text text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
 SET statement_timeout TO '15s'
AS $function$
WITH params AS (
 SELECT date_from AS f,date_to AS t,lower(COALESCE(search_text,'')) AS s,COALESCE(search_text,'') AS raw_s,
 -- Hebrew-tolerant fallback only when no invoice line in the range matches the plain search.
 (length(public.he_search_key(COALESCE(search_text,'')))>=3 AND NOT EXISTS (SELECT 1 FROM public.mart_procurement_invoice_lines x
   WHERE x.invoice_at>=date_from AND x.invoice_at<date_to+1
   AND strpos(lower(COALESCE(x.item_code,'')||' '||COALESCE(x.item_name,'')||' '||COALESCE(x.supplier_name,'')),lower(COALESCE(search_text,'')))>0)) AS use_key,
 (date_from IS NOT NULL AND date_to IS NOT NULL AND date_from<=date_to AND date_to-date_from<=3660) AS ok
), contracts AS (
 SELECT source_table,supports_full_snapshot,known_gap FROM public.bina_source_contracts
), inv_all AS MATERIALIZED (
 SELECT l.* FROM public.mart_procurement_invoice_lines l,params p
 WHERE p.ok AND (l.invoice_at IS NULL OR (l.invoice_at>=p.f AND l.invoice_at<p.t+1))
 AND (p.s='' OR strpos(lower(COALESCE(l.item_code,'')||' '||COALESCE(l.item_name,'')||' '||COALESCE(l.supplier_name,'')),p.s)>0 OR (p.use_key AND public.he_key_contains(COALESCE(l.item_code,'')||'|'||COALESCE(l.item_name,'')||'|'||COALESCE(l.supplier_name,''),p.raw_s)))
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

CREATE OR REPLACE FUNCTION public.get_landed_costs(file_id uuid DEFAULT NULL::uuid, search_text text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
 SET statement_timeout TO '15s'
AS $function$
WITH f AS MATERIALIZED (
  SELECT * FROM public.import_files i
  WHERE (file_id IS NULL OR i.id = file_id)
    AND (COALESCE(search_text,'') = '' OR strpos(lower(i.reference||' '||i.supplier_name||' '||COALESCE(i.po_document_no,'')||' '||i.origin_port||' '||COALESCE(i.paper_type,'')), lower(btrim(search_text))) > 0
      -- Hebrew-tolerant fallback: only when no import file matches the plain search.
      OR (public.he_key_contains(i.reference||'|'||i.supplier_name||'|'||COALESCE(i.po_document_no,'')||'|'||i.origin_port||'|'||COALESCE(i.paper_type,''), search_text)
          AND NOT EXISTS (SELECT 1 FROM public.import_files x WHERE (file_id IS NULL OR x.id = file_id)
            AND strpos(lower(x.reference||' '||x.supplier_name||' '||COALESCE(x.po_document_no,'')||' '||x.origin_port||' '||COALESCE(x.paper_type,'')), lower(btrim(search_text))) > 0)))
  ORDER BY i.updated_at DESC LIMIT 500
), d AS (
  SELECT f.id, dd.valid_from, dd.port_release_pct, dd.freight_amount_ils, dd.freight_basis_tons
  FROM f LEFT JOIN LATERAL (
    SELECT * FROM public.landed_cost_defaults x WHERE x.valid_from <= COALESCE(f.order_date, f.created_at::date)
    ORDER BY x.valid_from DESC LIMIT 1) dd ON true
), l AS (
  SELECT l.*, (l.kind = 'deposit' OR l.is_refundable_deposit) AS is_deposit,
    CASE WHEN l.currency = 'ILS' THEN l.amount
         WHEN l.fx_rate IS NOT NULL THEN l.amount * l.fx_rate
         WHEN l.currency = f.currency AND f.fx_rate IS NOT NULL THEN l.amount * f.fx_rate END AS amount_ils
  FROM public.import_cost_lines l JOIN f ON f.id = l.import_file_id
), k AS (
  SELECT import_file_id, stage, kind, count(*) AS n,
    CASE WHEN bool_or(amount_ils IS NULL) THEN NULL ELSE sum(amount_ils) END AS ils
  FROM l WHERE NOT is_deposit GROUP BY import_file_id, stage, kind
), kinds AS (
  SELECT f.id, kind FROM f CROSS JOIN unnest(ARRAY['goods','port_release','freight','customs','broker','insurance','other']) AS kind
), est_base AS (
  SELECT kinds.id, kinds.kind, k.n, k.ils FROM kinds LEFT JOIN k ON k.import_file_id = kinds.id AND k.kind = kinds.kind AND k.stage = 'estimated'
), est AS (
  SELECT e.id, e.kind,
    CASE WHEN e.n IS NOT NULL THEN e.ils
         WHEN e.kind = 'port_release' THEN g.ils * COALESCE(f.port_release_pct_override, d.port_release_pct) / 100
         WHEN e.kind = 'freight' THEN ceil(f.total_tons / d.freight_basis_tons) * d.freight_amount_ils
         WHEN e.kind = 'goods' THEN NULL
         ELSE 0 END AS ils,
    CASE WHEN e.n IS NOT NULL THEN 'lines'
         WHEN e.kind = 'port_release' AND f.port_release_pct_override IS NOT NULL THEN 'file_pct'
         WHEN e.kind IN ('port_release','freight') THEN 'default'
         WHEN e.kind = 'goods' THEN 'missing'
         ELSE 'none' END AS source
  FROM est_base e JOIN f ON f.id = e.id JOIN d ON d.id = e.id
  LEFT JOIN est_base g ON g.id = e.id AND g.kind = 'goods'
), fin_goods AS (
  SELECT e.id, COALESCE(k.ils, CASE WHEN k.n IS NULL THEN e.ils END) AS ils, k.n IS NOT NULL AS from_final
  FROM est e LEFT JOIN k ON k.import_file_id = e.id AND k.kind = 'goods' AND k.stage = 'final' WHERE e.kind = 'goods'
), fin AS (
  SELECT e.id, e.kind,
    CASE WHEN k.n IS NOT NULL THEN k.ils
         WHEN e.kind = 'goods' THEN e.ils
         WHEN e.kind = 'port_release' AND e.source IN ('default','file_pct') THEN fg.ils * COALESCE(f.port_release_pct_override, d.port_release_pct) / 100
         ELSE e.ils END AS ils,
    CASE WHEN k.n IS NOT NULL THEN 'lines'
         WHEN e.source IN ('default','file_pct','none','missing') THEN e.source
         ELSE 'estimate' END AS source
  FROM est e JOIN f ON f.id = e.id JOIN d ON d.id = e.id JOIN fin_goods fg ON fg.id = e.id
  LEFT JOIN k ON k.import_file_id = e.id AND k.kind = e.kind AND k.stage = 'final'
), stage_totals AS (
  SELECT id, 'estimated' AS stage, CASE WHEN bool_or(ils IS NULL) THEN NULL ELSE sum(ils) END AS total,
    jsonb_object_agg(kind, jsonb_build_object('ils', ils, 'source', source)) AS components FROM est GROUP BY id
  UNION ALL
  SELECT id, 'final', CASE WHEN bool_or(ils IS NULL) THEN NULL ELSE sum(ils) END,
    jsonb_object_agg(kind, jsonb_build_object('ils', ils, 'source', source)) FROM fin GROUP BY id
), deposits AS (
  SELECT import_file_id, CASE WHEN bool_or(amount_ils IS NULL) THEN NULL ELSE sum(amount_ils) END AS ils, count(*) AS n
  FROM l WHERE is_deposit GROUP BY import_file_id
), missing_fx AS (
  SELECT import_file_id, count(*) AS n FROM l WHERE amount_ils IS NULL GROUP BY import_file_id
), rows AS (
  SELECT f.id, f.reference, f.po_document_no, f.work_year, f.supplier_code, f.supplier_name, f.incoterm, f.origin_port,
    f.paper_type, f.currency, f.fx_rate, f.fx_date, f.total_tons, f.order_date, f.status,
    f.port_release_pct_override, f.notes, f.updated_at,
    jsonb_build_object('valid_from', d.valid_from, 'port_release_pct', d.port_release_pct,
      'freight_amount_ils', d.freight_amount_ils, 'freight_basis_tons', d.freight_basis_tons) AS defaults_applied,
    jsonb_build_object('total_ils', e.total, 'per_ton_ils', e.total / f.total_tons, 'components', e.components) AS estimated,
    jsonb_build_object('total_ils', fi.total, 'per_ton_ils', fi.total / f.total_tons, 'components', fi.components) AS final,
    COALESCE(dep.ils, 0) AS deposits_excluded_ils, COALESCE(dep.n, 0) AS deposit_lines,
    COALESCE(mf.n, 0) AS lines_missing_fx,
    (SELECT count(*) FROM l WHERE l.import_file_id = f.id) AS line_count
  FROM f JOIN d ON d.id = f.id
  JOIN stage_totals e ON e.id = f.id AND e.stage = 'estimated'
  JOIN stage_totals fi ON fi.id = f.id AND fi.stage = 'final'
  LEFT JOIN deposits dep ON dep.import_file_id = f.id
  LEFT JOIN missing_fx mf ON mf.import_file_id = f.id
)
SELECT jsonb_build_object(
  'files', COALESCE((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.updated_at DESC) FROM rows r), '[]'::jsonb),
  'lines', CASE WHEN file_id IS NULL THEN '[]'::jsonb ELSE COALESCE((SELECT jsonb_agg(to_jsonb(x) - 'import_file_id' ORDER BY x.position) FROM l x), '[]'::jsonb) END,
  'defaults', COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.valid_from DESC) FROM public.landed_cost_defaults x), '[]'::jsonb),
  'formula', 'goods + port_release(default % of goods unless overridden) + freight(ceil(tons/basis) x amount unless overridden) + customs + broker + insurance + other; refundable deposits excluded; each line converted to ILS at its own rate',
  'truncated', (SELECT count(*) >= 500 FROM f)
);
$function$;

CREATE OR REPLACE FUNCTION public.search_sales_client_activity(p_search text, p_limit integer DEFAULT 12)
 RETURNS SETOF mart_sales_client_activity
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
  SELECT activity.*
  FROM public.mart_sales_client_activity activity
  WHERE
    activity.customer_name NOT LIKE '%??%'
    AND (
      NULLIF(trim(p_search), '') IS NULL
      OR activity.customer_name ILIKE ('%' || trim(p_search) || '%')
      OR public.he_key_contains(activity.customer_name, p_search)
      OR extensions.similarity(lower(activity.customer_name), lower(trim(p_search))) >= 0.18
    )
  ORDER BY
    CASE
      WHEN lower(activity.customer_name) = lower(trim(p_search)) THEN 0
      WHEN activity.customer_name ILIKE (trim(p_search) || '%') THEN 1
      WHEN activity.customer_name ILIKE ('%' || trim(p_search) || '%') THEN 2
      WHEN public.he_key_contains(activity.customer_name, p_search) THEN 3
      ELSE 4
    END,
    extensions.similarity(lower(activity.customer_name), lower(trim(p_search))) DESC,
    activity.combined_score DESC
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 12), 1), 30);
$function$;

CREATE OR REPLACE FUNCTION public.get_sales_dashboard_summary(p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_to timestamp with time zone DEFAULT NULL::timestamp with time zone, p_activity_sales_user_id uuid DEFAULT NULL::uuid, p_activity_salesperson text DEFAULT NULL::text, p_account_manager text DEFAULT NULL::text, p_client_search text DEFAULT NULL::text, p_event_type text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_customer_group text DEFAULT NULL::text, p_area text DEFAULT NULL::text, p_dormancy_bucket text DEFAULT NULL::text, p_coverage text DEFAULT NULL::text)
 RETURNS TABLE(currency_code text, activity_count bigint, unique_client_count bigint, open_count bigint, won_count bigint, lost_count bigint, meeting_count bigint, call_count bigint, lead_count bigint, sale_count bigint, follow_up_count bigint, open_follow_up_count bigint, overdue_follow_up_count bigint, estimated_pipeline numeric, won_revenue numeric, coverage_scope text, is_complete_contact_history boolean, freshness_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    COALESCE(NULLIF(a.currency, ''), 'ILS') AS currency_code,
    COUNT(*)::bigint,
    COUNT(DISTINCT a.client_ref)::bigint,
    COUNT(*) FILTER (WHERE a.status IN ('new', 'open', 'follow_up'))::bigint,
    COUNT(*) FILTER (WHERE a.status = 'won')::bigint,
    COUNT(*) FILTER (WHERE a.status = 'lost')::bigint,
    COUNT(*) FILTER (WHERE a.event_type = 'meeting')::bigint,
    COUNT(*) FILTER (WHERE a.event_type = 'call')::bigint,
    COUNT(*) FILTER (WHERE a.event_type = 'lead')::bigint,
    COUNT(*) FILTER (WHERE a.event_type = 'sale')::bigint,
    COUNT(*) FILTER (WHERE a.event_type = 'follow_up')::bigint,
    COUNT(*) FILTER (WHERE a.status = 'follow_up')::bigint,
    COUNT(*) FILTER (
      WHERE a.status = 'follow_up'
        AND a.next_action_date < (now() AT TIME ZONE 'Asia/Jerusalem')::date
    )::bigint,
    COALESCE(SUM(a.estimated_revenue) FILTER (
      WHERE a.status IN ('new', 'open', 'follow_up')
    ), 0)::numeric,
    COALESCE(SUM(a.actual_revenue) FILTER (WHERE a.status = 'won'), 0)::numeric,
    'gestelit_only'::text,
    false,
    MAX(a.updated_at)
  FROM public.mart_sales_activity_scoped a
  WHERE a.event_at >= COALESCE(p_from, '-infinity'::timestamptz)
    AND a.event_at <= COALESCE(p_to, 'infinity'::timestamptz)
    AND (p_activity_sales_user_id IS NULL OR a.sales_user_id = p_activity_sales_user_id)
    AND (p_activity_salesperson IS NULL OR a.salesperson ILIKE '%' || p_activity_salesperson || '%')
    AND (p_account_manager IS NULL OR a.account_manager ILIKE '%' || p_account_manager || '%')
    AND (
      p_client_search IS NULL
      OR a.customer_name ILIKE '%' || p_client_search || '%'
      OR a.customer_code::text = trim(p_client_search)
      -- Hebrew-tolerant fallback, same rule as the activity list (lib/data/sales-log.ts clientFilter).
      OR (public.he_key_contains(a.customer_name, p_client_search)
          AND NOT EXISTS (SELECT 1 FROM public.mart_sales_activity_scoped x
            WHERE x.customer_name ILIKE '%' || p_client_search || '%' OR x.customer_code::text = trim(p_client_search)))
    )
    AND (p_event_type IS NULL OR a.event_type = p_event_type)
    AND (p_status IS NULL OR a.status = p_status)
    AND (p_customer_group IS NULL OR a.customer_group = p_customer_group)
    AND (p_area IS NULL OR a.area = p_area)
    AND (p_dormancy_bucket IS NULL OR a.dormancy_bucket = p_dormancy_bucket)
    AND (p_coverage IS NULL OR a.coverage_scope = p_coverage)
  GROUP BY COALESCE(NULLIF(a.currency, ''), 'ILS')
  ORDER BY currency_code;
$function$;

CREATE OR REPLACE FUNCTION public.get_filtered_bina_sales_total(p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_to timestamp with time zone DEFAULT NULL::timestamp with time zone, p_salesperson text DEFAULT NULL::text, p_client_search text DEFAULT NULL::text)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(SUM(s.total_amount), 0)::numeric
  FROM public.mart_bina_sales_status s
  WHERE s.invoice_at >= COALESCE(p_from, '-infinity'::timestamptz)
    AND s.invoice_at <= COALESCE(p_to, 'infinity'::timestamptz)
    AND (NULLIF(trim(p_salesperson), '') IS NULL OR s.salesperson ILIKE '%' || trim(p_salesperson) || '%')
    AND (
      NULLIF(trim(p_client_search), '') IS NULL
      OR s.customer_name ILIKE '%' || trim(p_client_search) || '%'
      OR s.customer_code::text = trim(p_client_search)
      -- Hebrew-tolerant fallback, same rule as the recent BINA sales list (lib/data/sales-log.ts).
      OR (public.he_key_contains(s.customer_name, p_client_search)
          AND NOT EXISTS (SELECT 1 FROM public.mart_bina_sales_status x
            WHERE x.customer_name ILIKE '%' || trim(p_client_search) || '%' OR x.customer_code::text = trim(p_client_search)))
    );
$function$;

COMMIT; NOTIFY pgrst,'reload schema';
