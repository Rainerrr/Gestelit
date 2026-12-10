-- Old vs new output of every changed object (run snapshot-outputs.sql as before_ and after_ first).
-- Every row must report 0 | 0: rows only in the old output, rows only in the new output (the admin dashboard's
-- asOf = now() is left out).
SET client_min_messages = warning;
SELECT 'mart_bina_latest_table_runs' AS object,
  (SELECT count(*) FROM (SELECT * FROM gen.snap_before_ltr EXCEPT ALL SELECT * FROM gen.snap_after_ltr) x) AS only_old,
  (SELECT count(*) FROM (SELECT * FROM gen.snap_after_ltr EXCEPT ALL SELECT * FROM gen.snap_before_ltr) x) AS only_new
UNION ALL SELECT 'mart_bina_metric_trust',
  (SELECT count(*) FROM (SELECT * FROM gen.snap_before_trust EXCEPT ALL SELECT * FROM gen.snap_after_trust) x),
  (SELECT count(*) FROM (SELECT * FROM gen.snap_after_trust EXCEPT ALL SELECT * FROM gen.snap_before_trust) x)
UNION ALL SELECT 'get_procurement_data_check (6 parameter sets)',
  (SELECT count(*) FROM (SELECT f, t, s, out::text FROM gen.snap_before_pdc EXCEPT ALL SELECT f, t, s, out::text FROM gen.snap_after_pdc) x),
  (SELECT count(*) FROM (SELECT f, t, s, out::text FROM gen.snap_after_pdc EXCEPT ALL SELECT f, t, s, out::text FROM gen.snap_before_pdc) x)
UNION ALL SELECT 'mart_sales_client_activity_scoped (all rows)',
  (SELECT count(*) FROM (SELECT * FROM gen.snap_before_csa EXCEPT ALL SELECT * FROM gen.snap_after_csa) x),
  (SELECT count(*) FROM (SELECT * FROM gen.snap_after_csa EXCEPT ALL SELECT * FROM gen.snap_before_csa) x)
UNION ALL SELECT 'search_sales_client_activity(+_scoped), ordered',
  (SELECT count(*) FROM (SELECT q, a::text, b::text FROM gen.snap_before_search EXCEPT ALL SELECT q, a::text, b::text FROM gen.snap_after_search) x),
  (SELECT count(*) FROM (SELECT q, a::text, b::text FROM gen.snap_after_search EXCEPT ALL SELECT q, a::text, b::text FROM gen.snap_before_search) x)
UNION ALL SELECT 'RPC JSON: analysis x2, summary_v2, production, admin dashboard',
  (SELECT count(*) FROM (SELECT k, (v - 'asOf')::text FROM gen.snap_before_rpc EXCEPT ALL SELECT k, (v - 'asOf')::text FROM gen.snap_after_rpc) x),
  (SELECT count(*) FROM (SELECT k, (v - 'asOf')::text FROM gen.snap_after_rpc EXCEPT ALL SELECT k, (v - 'asOf')::text FROM gen.snap_before_rpc) x)
UNION ALL SELECT 'work-order page 1 (order kept)',
  (SELECT count(*) FROM (SELECT row_number() OVER (), * FROM gen.snap_before_wo EXCEPT ALL SELECT row_number() OVER (), * FROM gen.snap_after_wo) x),
  (SELECT count(*) FROM (SELECT row_number() OVER (), * FROM gen.snap_after_wo EXCEPT ALL SELECT row_number() OVER (), * FROM gen.snap_before_wo) x);

-------------------------------------------------------------------------------------------------------------
-- Sales feed / client list (20261214100000_sales_feed_profile_once.sql). Needs the pre-migration views as gen_old.*
-- (sales-old-views.sql) and, for strict page order, gen-sales-edges.sql (unique created_at + edge cases). Every query
-- runs against gen_old.<view> and public.<view> in ONE statement (same now(), same snapshot).
--  strict:     the page (row number + every column) must be identical;
--  tie-aware:  for orders with ties (event_at only, callback date, combined_score), the page's sort keys must be
--              identical row by row, and the whole unpaged result must be the same multiset of rows.
-- Every line must report 0 | 0 | 0 (rows only in old, rows only in new, count difference).
-------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION gen.sales_diff(p_view text, p_cols text, p_where text, p_order text, p_limit int, p_offset int,
  p_strict boolean, p_keys text DEFAULT NULL, OUT only_old bigint, OUT only_new bigint, OUT count_diff bigint)
LANGUAGE plpgsql AS $$
DECLARE page text := CASE WHEN p_strict THEN p_cols ELSE p_keys END;
BEGIN
  EXECUTE format($q$
    WITH o AS (SELECT row_number() OVER () AS rn, x.* FROM (SELECT %2$s FROM gen_old.%1$s WHERE %3$s ORDER BY %4$s LIMIT %5$s OFFSET %6$s) x),
         n AS (SELECT row_number() OVER () AS rn, x.* FROM (SELECT %2$s FROM public.%1$s WHERE %3$s ORDER BY %4$s LIMIT %5$s OFFSET %6$s) x)
    SELECT (SELECT count(*) FROM (SELECT * FROM o EXCEPT ALL SELECT * FROM n) a), (SELECT count(*) FROM (SELECT * FROM n EXCEPT ALL SELECT * FROM o) b),
      (SELECT count(*) FROM gen_old.%1$s WHERE %3$s) - (SELECT count(*) FROM public.%1$s WHERE %3$s)$q$,
    p_view, page, p_where, p_order, p_limit, p_offset) INTO only_old, only_new, count_diff;
  IF NOT p_strict THEN
    EXECUTE format($q$SELECT %3$s + (SELECT count(*) FROM (SELECT %2$s FROM gen_old.%1$s WHERE %4$s EXCEPT ALL SELECT %2$s FROM public.%1$s WHERE %4$s) a),
      %5$s + (SELECT count(*) FROM (SELECT %2$s FROM public.%1$s WHERE %4$s EXCEPT ALL SELECT %2$s FROM gen_old.%1$s WHERE %4$s) b)$q$,
      p_view, p_cols, only_old, p_where, only_new) INTO only_old, only_new;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION gen.sales_feed_cols() RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT 'id,sales_user_id,event_type,event_at,salesperson,customer_name,customer_code,local_client_id,client_ref,contact_person,'
    'contact_occurred,raw_note,ai_summary,ai_next_action,next_action_date,estimated_revenue,actual_revenue,currency,status,source,'
    'customer_group,account_manager,account_manager_sales_user_id,created_at,updated_at,metadata->>''quickOutcome'' AS quick_outcome'
$$;

DROP TABLE IF EXISTS gen.sales_cases;
CREATE TABLE gen.sales_cases(label text, view text, cols text, w text, ord text, lim int, off int, strict boolean, keys text);
-- Activity feed (fetchSalesActivityFeed): scopes x ranges x offsets x sorts, then every filter.
INSERT INTO gen.sales_cases
SELECT format('feed %s %s %s off %s', sc.name, rg.name, so.name, o.off), 'mart_sales_activity_scoped', gen.sales_feed_cols(),
  sc.w || ' AND ' || rg.w, so.ord, 50, o.off, so.strict, so.keys
FROM (VALUES
  ('team', 'true'),
  ('mine rep0', 'sales_user_id = (SELECT id FROM public.sales_users ORDER BY email LIMIT 1)'),
  ('mine rep7', 'sales_user_id = (SELECT id FROM public.sales_users ORDER BY email LIMIT 1 OFFSET 7)'),
  ('my_customers rep0', 'account_manager_sales_user_id = (SELECT id FROM public.sales_users ORDER BY email LIMIT 1)'),
  ('my_customers rep3', 'account_manager_sales_user_id = (SELECT id FROM public.sales_users ORDER BY email LIMIT 1 OFFSET 3)'),
  ('my_customers rep11', 'account_manager_sales_user_id = (SELECT id FROM public.sales_users ORDER BY email LIMIT 1 OFFSET 11)'),
  ('team owner rep5', 'account_manager_sales_user_id = (SELECT id FROM public.sales_users ORDER BY email LIMIT 1 OFFSET 5)'),
  ('team loggers 3rd+4th', 'sales_user_id IN (SELECT id FROM public.sales_users ORDER BY email LIMIT 2 OFFSET 2)')
) sc(name, w)
CROSS JOIN (VALUES
  ('7d', $$event_at >= now() - interval '7 days' AND event_at <= now()$$),
  ('30d', $$event_at >= now() - interval '30 days' AND event_at <= now()$$),
  ('1y', $$event_at >= now() - interval '365 days'$$),
  ('2025', $$event_at >= '2025-01-01T00:00:00+02:00' AND event_at <= '2025-12-31T23:59:59.999+02:00'$$),
  ('all', 'true')
) rg(name, w)
CROSS JOIN (VALUES
  ('newest', 'event_at DESC, created_at DESC', true, NULL),
  ('oldest', 'event_at ASC, created_at ASC', true, NULL),
  ('callback', 'next_action_date ASC NULLS LAST, event_at DESC', false, 'next_action_date, event_at')
) so(name, ord, strict, keys)
CROSS JOIN (VALUES (0), (50), (500)) o(off);
INSERT INTO gen.sales_cases
SELECT 'feed filter ' || f.name, 'mart_sales_activity_scoped', gen.sales_feed_cols(), f.w, 'event_at DESC, created_at DESC', 50, o.off, true, NULL
FROM (VALUES
  ('status won', $$status = 'won'$$),
  ('outcome quote_sent', $$metadata->>'quickOutcome' = 'quote_sent' AND NOT status IN ('won','lost')$$),
  ('type call 1y', $$event_type = 'call' AND event_at >= now() - interval '365 days'$$),
  ('due overdue', $$status IN ('new','open','follow_up') AND next_action_date < current_date$$),
  ('due today', $$status IN ('new','open','follow_up') AND next_action_date = current_date$$),
  ('due upcoming my_customers', $$status IN ('new','open','follow_up') AND next_action_date > current_date AND account_manager_sales_user_id = (SELECT id FROM public.sales_users ORDER BY email LIMIT 1 OFFSET 3)$$),
  ('client_ref bina', $$client_ref = 'bina:1007'$$),
  ('client_ref bina twin', $$client_ref = 'bina:1003'$$),
  ('client_ref name', $$client_ref = 'name:שם לא מוכר 3'$$),
  ('client_ref local', $$client_ref IN (SELECT 'local:' || id FROM public.pending_bina_clients ORDER BY id LIMIT 3)$$),
  ('client name ilike', $$customer_name ILIKE '%מקומי%'$$),
  ('client name or code', $$(customer_name ILIKE '%10%' OR customer_code = 1010)$$),
  ('search plain 5 cols', $$(customer_name ILIKE '%הזמנה 12%' OR salesperson ILIKE '%הזמנה 12%' OR raw_note ILIKE '%הזמנה 12%' OR ai_summary ILIKE '%הזמנה 12%' OR ai_next_action ILIKE '%הזמנה 12%')$$),
  ('search key tier', $$(he_search_key(customer_name) LIKE '%' || he_search_key('לקוח חדש') || '%' OR he_search_key(raw_note) LIKE '%' || he_search_key('הערה') || '%')$$),
  ('search edge note', $$raw_note ILIKE 'edge:%'$$),
  ('group', $$customer_group = 'דפוס'$$),
  ('area', $$area IS NOT NULL$$),
  ('dormancy dormant', $$dormancy_bucket = 'dormant'$$),
  ('dormancy unknown', $$dormancy_bucket = 'unknown'$$),
  ('account_manager ilike', $$account_manager ILIKE '%יוסי%'$$),
  ('no owner', $$account_manager_sales_user_id IS NULL$$),
  ('coverage', $$coverage_scope = 'gestelit_only'$$)
) f(name, w)
CROSS JOIN (VALUES (0), (50)) o(off);
-- Summary pages (SUMMARY_COLUMNS, 1000 rows a page).
INSERT INTO gen.sales_cases
SELECT 'summary ' || r.name || ' page ' || o.off / 1000, 'mart_sales_activity_scoped',
  $$sales_user_id,salesperson,event_type,status,metadata->>'quickOutcome' AS quick_outcome$$, r.w, 'event_at DESC, created_at DESC', 1000, o.off, true, NULL
FROM (VALUES ('1y', $$event_at >= now() - interval '365 days'$$), ('my_customers rep3 all', $$account_manager_sales_user_id = (SELECT id FROM public.sales_users ORDER BY email LIMIT 1 OFFSET 3)$$)) r(name, w)
CROSS JOIN (VALUES (0), (1000), (5000)) o(off);
-- fetchSalesActivities / report rows / AI query: select *, event_at only (ties -> tie-aware).
INSERT INTO gen.sales_cases
SELECT 'activities * ' || r.name || ' off ' || o.off, 'mart_sales_activity_scoped', '*', r.w, 'event_at DESC', 50, o.off, false, 'event_at'
FROM (VALUES ('30d', $$event_at >= now() - interval '30 days'$$),
  ('report 90d my_customers', $$event_at >= now() - interval '90 days' AND event_at <= now() AND account_manager_sales_user_id = (SELECT id FROM public.sales_users ORDER BY email LIMIT 1 OFFSET 3)$$),
  ('report 1y logger', $$event_at >= now() - interval '365 days' AND sales_user_id = (SELECT id FROM public.sales_users ORDER BY email LIMIT 1 OFFSET 6)$$),
  ('dormancy attention', $$dormancy_bucket = 'attention'$$)) r(name, w)
CROSS JOIN (VALUES (0), (200)) o(off);
-- Client list (fetchSalesClients, AI tools): combined_score has ties -> tie-aware; plus whole-view compares.
INSERT INTO gen.sales_cases VALUES
  ('clients top 20', 'mart_sales_client_activity_scoped', '*', 'true', 'combined_score DESC', 20, 0, false, 'combined_score'),
  ('clients top 20 search name/salesperson', 'mart_sales_client_activity_scoped', '*', $$(customer_name ILIKE '%א%' OR salesperson ILIKE '%דני%')$$, 'combined_score DESC', 20, 0, false, 'combined_score'),
  ('clients top 20 search key', 'mart_sales_client_activity_scoped', '*', $$he_search_key(customer_name) LIKE '%' || he_search_key('מקומי') || '%'$$, 'combined_score DESC', 20, 0, false, 'combined_score'),
  ('clients by codes (inactive tool)', 'mart_sales_client_activity_scoped', 'customer_name,customer_code,last_activity_at,last_invoice_at,invoice_count,salesperson', 'customer_code BETWEEN 1001 AND 1300', 'customer_code', 5000, 0, true, NULL),
  ('clients all rows', 'mart_sales_client_activity_scoped', '*', 'true', 'combined_score DESC', 100000, 0, false, 'combined_score'),
  ('profile all rows', 'mart_sales_client_profile', '*', 'true', 'client_ref', 100000, 0, true, NULL),
  ('touch history all rows', 'mart_sales_client_touch_history', '*', 'true', 'activity_id', 100000, 0, true, NULL),
  ('feed view all rows, all columns', 'mart_sales_activity_scoped', '*', 'true', 'id', 100000, 0, true, NULL);

DROP TABLE IF EXISTS gen.sales_results;
CREATE TABLE gen.sales_results AS
SELECT c.label, d.* FROM gen.sales_cases c CROSS JOIN LATERAL gen.sales_diff(c.view, c.cols, c.w, c.ord, c.lim, c.off, c.strict, c.keys) d;
SELECT 'sales cases: ' || count(*) AS cases, count(*) FILTER (WHERE only_old <> 0 OR only_new <> 0 OR count_diff <> 0) AS failing
FROM gen.sales_results;
SELECT * FROM gen.sales_results WHERE only_old <> 0 OR only_new <> 0 OR count_diff <> 0;
