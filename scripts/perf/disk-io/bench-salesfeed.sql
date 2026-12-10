-- Sales feed / client list reads as PostgREST sends them (page CTE + exact count in one statement), at production
-- work_mem (gen.measure). Run once per schema on the same database: s=gen_old is the pre-migration views
-- (sales-old-views.sql), s=public the migrated ones.
-- usage: psql -v run=before -v s=gen_old -f bench-salesfeed.sql ; psql -v run=after -v s=public -f bench-salesfeed.sql
\set ON_ERROR_STOP 1
SET client_min_messages = warning;
DELETE FROM gen.results WHERE run = :'run';
CREATE OR REPLACE FUNCTION gen.pgrst(p_view text, p_cols text, p_where text, p_order text, p_limit int, p_offset int)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT format($q$WITH pgrst_source AS (SELECT %2$s FROM %1$s WHERE %3$s ORDER BY %4$s LIMIT %5$s OFFSET %6$s)
    SELECT (SELECT pg_catalog.count(*) FROM (SELECT 1 FROM %1$s WHERE %3$s) _c) AS total_result_set,
      pg_catalog.count(_t) AS page_total, coalesce(json_agg(_t), '[]')::text AS body FROM (SELECT * FROM pgrst_source) _t$q$,
    p_view, p_cols, p_where, p_order, p_limit, p_offset)
$$;
CREATE OR REPLACE FUNCTION gen.feed_cols() RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT 'id,sales_user_id,event_type,event_at,salesperson,customer_name,customer_code,local_client_id,client_ref,contact_person,'
    'contact_occurred,raw_note,ai_summary,ai_next_action,next_action_date,estimated_revenue,actual_revenue,currency,status,source,'
    'customer_group,account_manager,account_manager_sales_user_id,created_at,updated_at,metadata->>''quickOutcome'' AS quick_outcome'
$$;
SELECT gen.measure(:'run', 'S1 feed team 30d page 1 + count', gen.pgrst(:'s' || '.mart_sales_activity_scoped', gen.feed_cols(),
  $w$event_at >= now() - interval '30 days' AND event_at <= now()$w$, 'event_at DESC, created_at DESC', 50, 0), 3);
SELECT gen.measure(:'run', 'S2 feed mine 90d page 1 + count', gen.pgrst(:'s' || '.mart_sales_activity_scoped', gen.feed_cols(),
  ($w$sales_user_id = (SELECT id FROM public.sales_users ORDER BY email LIMIT 1 OFFSET 4) AND event_at >= now() - interval '90 days'$w$), 'event_at DESC, created_at DESC', 50, 0), 3);
SELECT gen.measure(:'run', 'S3 feed my_customers 30d page 1 + count', gen.pgrst(:'s' || '.mart_sales_activity_scoped', gen.feed_cols(),
  ($w$account_manager_sales_user_id = (SELECT id FROM public.sales_users ORDER BY email LIMIT 1 OFFSET 4) AND event_at >= now() - interval '30 days'$w$), 'event_at DESC, created_at DESC', 50, 0), 3);
SELECT gen.measure(:'run', 'S3b feed my_customers 1y offset 100 + count', gen.pgrst(:'s' || '.mart_sales_activity_scoped', gen.feed_cols(),
  ($w$account_manager_sales_user_id = (SELECT id FROM public.sales_users ORDER BY email LIMIT 1 OFFSET 4) AND event_at >= now() - interval '365 days'$w$), 'event_at DESC, created_at DESC', 50, 100), 3);
SELECT gen.measure(:'run', 'S3c feed one client (client_ref) all time + count', gen.pgrst(:'s' || '.mart_sales_activity_scoped', gen.feed_cols(),
  $w$client_ref = 'bina:1200'$w$, 'event_at DESC, created_at DESC', 50, 0), 3);
SELECT gen.measure(:'run', 'S4 feed team 1y offset 500 + count', gen.pgrst(:'s' || '.mart_sales_activity_scoped', gen.feed_cols(),
  $w$event_at >= now() - interval '365 days'$w$, 'event_at DESC, created_at DESC', 50, 500), 3);
SELECT gen.measure(:'run', 'S5 feed summary page 1y (1000 rows) + count', gen.pgrst(:'s' || '.mart_sales_activity_scoped',
  $c$sales_user_id,salesperson,event_type,status,metadata->>'quickOutcome' AS quick_outcome$c$,
  $w$event_at >= now() - interval '365 days'$w$, 'event_at DESC, created_at DESC', 1000, 0), 3);
SELECT gen.measure(:'run', 'S6 feed team 30d search + count', gen.pgrst(:'s' || '.mart_sales_activity_scoped', gen.feed_cols(),
  $w$event_at >= now() - interval '30 days' AND (customer_name ILIKE '%הזמנה%' OR salesperson ILIKE '%הזמנה%' OR raw_note ILIKE '%הזמנה 1%' OR ai_summary ILIKE '%הזמנה%' OR ai_next_action ILIKE '%הזמנה%')$w$,
  'event_at DESC, created_at DESC', 50, 0), 3);
SELECT gen.measure(:'run', 'S7 feed callback sort, due overdue + count', gen.pgrst(:'s' || '.mart_sales_activity_scoped', gen.feed_cols(),
  $w$status IN ('new','open','follow_up') AND next_action_date < current_date$w$, 'next_action_date ASC NULLS LAST, event_at DESC', 50, 0), 3);
SELECT gen.measure(:'run', 'S8 activities (select *) 30d + count', gen.pgrst(:'s' || '.mart_sales_activity_scoped', '*',
  $w$event_at >= now() - interval '30 days'$w$, 'event_at DESC', 50, 0), 3);
SELECT gen.measure(:'run', 'C1 client list combined_score limit 20', format($q$SELECT * FROM %s.mart_sales_client_activity_scoped ORDER BY combined_score DESC LIMIT 20$q$, :'s'), 3);
SELECT gen.measure(:'run', 'C2 client list search limit 20', format($q$SELECT * FROM %s.mart_sales_client_activity_scoped WHERE customer_name ILIKE '%%א%%' OR salesperson ILIKE '%%דני%%' ORDER BY combined_score DESC LIMIT 20$q$, :'s'), 3);
SELECT gen.measure(:'run', 'C3 client list 5000 (AI table tool)', format($q$SELECT customer_name,customer_code,last_activity_at,last_invoice_at,invoice_count,salesperson FROM %s.mart_sales_client_activity_scoped LIMIT 5000$q$, :'s'), 3);
SELECT gen.measure(:'run', 'P1 client profile (all rows)', format($q$SELECT * FROM %s.mart_sales_client_profile$q$, :'s'), 3);
SELECT run, label, ms, shared_hit + shared_read AS buffers, temp_read, temp_written FROM gen.results WHERE run = :'run' ORDER BY label;
