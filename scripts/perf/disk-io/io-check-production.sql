-- Gestelit production disk-IO check (read-only). Goes with deploy-2026-12-13-io.sql (parts 1-17) and deploy-2026-12-14-salesfeed.sql (parts 18-21).
-- Every part is SELECT or EXPLAIN only. EXPLAIN ANALYZE appears only on statements that read (no function here
-- that writes is ever executed). The Supabase SQL editor shows only the last result set: select ONE part
-- (from its "-- PART" line to the next) and run it. Run the parts before the deploy, then again after it.
-- Numbers in brackets are from a local copy with production-like volumes (2.3 GB), before -> after.

-- PART 1. Top statements by disk IO since the last stats reset (MB of 8 kB blocks).
SELECT round((s.shared_blks_read + s.temp_blks_read + s.temp_blks_written + s.shared_blks_written) * 8 / 1024.0) AS io_mb,
  round(s.shared_blks_read * 8 / 1024.0) AS read_mb,
  round((s.temp_blks_read + s.temp_blks_written) * 8 / 1024.0) AS temp_mb,
  s.calls, round(s.mean_exec_time) AS mean_ms, left(regexp_replace(s.query, '\s+', ' ', 'g'), 160) AS query
FROM extensions.pg_stat_statements s
ORDER BY s.shared_blks_read + s.temp_blks_read + s.temp_blks_written + s.shared_blks_written DESC
LIMIT 25;

-- PART 2. Before the deploy: are the whole-document GIN indexes on the BINA tables ever used? (The deploy drops
-- them; idx_scan should be 0 or near 0. A non-zero count means some ad-hoc query used one.)
SELECT s.relname AS table_name, s.indexrelname AS index_name, s.idx_scan,
  pg_size_pretty(pg_relation_size(s.indexrelid)) AS index_size, pg_size_pretty(pg_relation_size(s.relid)) AS table_size
FROM pg_stat_user_indexes s
WHERE s.schemaname = 'public' AND s.indexrelname LIKE 'bina\_%\_data_gin'
ORDER BY pg_relation_size(s.indexrelid) DESC;

-- PART 3. Sizes: biggest tables and the sync history tables. [after: bina_sync_* stop growing past 30 days]
SELECT c.relname, c.relkind, pg_size_pretty(pg_total_relation_size(c.oid)) AS total,
  pg_size_pretty(pg_indexes_size(c.oid)) AS indexes, s.n_live_tup, s.n_dead_tup, s.last_autovacuum
FROM pg_class c LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'm')
ORDER BY pg_total_relation_size(c.oid) DESC
LIMIT 30;

-- PART 4. Freshness chip / sync screen / both BINA dashboards read this view.
-- [265,541 buffers -> 178 buffers; 99 ms -> 0.3 ms]
EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM public.mart_bina_metric_trust ORDER BY domain, source_table;

-- PART 5. Sync screen: newest 20 sync log rows. [6,743 buffers (full scan + sort) -> 4]
EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM public.bina_sync_log ORDER BY created_at DESC LIMIT 20;

-- PART 6. BINA dashboard summary (reads the freshness view 4 times). [1,062,164 buffers -> 728; 350 ms -> 1.6 ms]
EXPLAIN (ANALYZE, BUFFERS) SELECT public.rpc_bina_dashboard_summary_v2('{}'::jsonb);

-- PART 7. Production dashboard. [280,933 buffers + 8,630 temp -> 15,381 buffers + 0 temp]
EXPLAIN (ANALYZE, BUFFERS) SELECT public.rpc_bina_production_dashboard('{"limit":1000}'::jsonb);

-- PART 8. Work-order list, first page (PostgREST GET mart_bina_work_order_status). [120,981 buffers -> 575]
EXPLAIN (ANALYZE, BUFFERS)
SELECT bina_id, work_order_id, customer_name, customer_code, title, customer_order_ref, status_code, status_text, bina_quantity,
  created_at, received_at, due_at, synced_at, gestelit_job_id, gestelit_job_number, gestelit_due_date, gestelit_item_count,
  gestelit_planned_quantity, gestelit_completed_good, bina_production_row_count, link_status
FROM public.mart_bina_work_order_status
ORDER BY received_at DESC NULLS LAST, work_order_id DESC NULLS LAST, bina_id
LIMIT 50;

-- PART 9. Procurement data check, one year. [30,844 buffers -> 632; with a search: 97,523 -> 2,678]
EXPLAIN (ANALYZE, BUFFERS) SELECT public.get_procurement_data_check((current_date - 365), current_date, '');

-- PART 10. Procurement analysis, five years. [temp 34,191 blocks -> 0]
EXPLAIN (ANALYZE, BUFFERS) SELECT public.get_procurement_analysis((current_date - 1826), current_date, '', NULL, NULL);

-- PART 11. Sales clients by score (PostgREST GET mart_sales_client_activity_scoped, the daily-log client list).
-- Before the deploy this can be slow and spill gigabytes of temp: run it once.
-- [444,616 temp blocks (3.4 GB) -> 4,646; 6.7 s -> 1.5 s]
EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM public.mart_sales_client_activity_scoped ORDER BY combined_score DESC LIMIT 20;

-- PART 12. New-client name match (RPC search_sales_client_activity). [temp 946 blocks -> 0]
EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM public.search_sales_client_activity('דפוס', 5);

-- PART 13. Sales activity feed, last 30 days (PostgREST GET mart_sales_activity_scoped). Unchanged by this deploy
-- (still ~2.6k temp blocks per call at 2 MB work_mem); here to watch.
EXPLAIN (ANALYZE, BUFFERS)
SELECT * FROM public.mart_sales_activity_scoped WHERE event_at >= now() - interval '30 days'
ORDER BY event_at DESC, created_at DESC LIMIT 50;

-- PART 14. Admin dashboard. [temp 3,715 blocks -> 0]
EXPLAIN (ANALYZE, BUFFERS) SELECT public.get_admin_dashboard(date_trunc('month', current_date)::date, current_date,
  (date_trunc('month', current_date) - interval '1 month')::date, (date_trunc('month', current_date) - interval '1 day')::date);

-- PART 15. Procurement refresh, plan only (it writes, so never ANALYZE). Before: REFRESH MATERIALIZED VIEW
-- (relkind m). After: relkind r, the queue holds only changes not yet applied (normally 0 right after a sync).
SELECT c.relkind AS mart_procurement_invoice_lines_mat_kind,
  (SELECT count(*) FROM public.mart_procurement_invoice_lines_mat) AS stored_lines,
  (SELECT count(*) FROM public.mart_procurement_invoice_lines) AS view_lines,
  to_regclass('public.procurement_invoice_lines_queue') IS NOT NULL AS has_queue,
  (SELECT count(*) FROM pg_trigger WHERE tgname LIKE 'procurement_lines_queue_%') AS queue_triggers
FROM pg_class c WHERE c.oid = 'public.mart_procurement_invoice_lines_mat'::regclass;

-- PART 16. After the deploy: stored lines equal the live view (both numbers 0). Reads both; ~1 s.
SELECT
  (SELECT count(*) FROM (SELECT bina_id, item_code, item_name, unit, quantity, unit_price, line_amount, currency, supplier_code,
     supplier_name, invoice_no, work_year, invoice_at, quarter, synced_at FROM public.mart_procurement_invoice_lines_mat
     EXCEPT ALL SELECT * FROM public.mart_procurement_invoice_lines) x) AS stored_not_in_view,
  (SELECT count(*) FROM (SELECT * FROM public.mart_procurement_invoice_lines
     EXCEPT ALL SELECT bina_id, item_code, item_name, unit, quantity, unit_price, line_amount, currency, supplier_code,
     supplier_name, invoice_no, work_year, invoice_at, quarter, synced_at FROM public.mart_procurement_invoice_lines_mat) x) AS view_not_stored,
  (SELECT count(*) FROM public.procurement_invoice_lines_queue) AS queued_changes;

-- PART 17. After the deploy: function-local work_mem, dropped indexes, sync history window.
SELECT 'work_mem functions' AS check, string_agg(p.proname, ', ' ORDER BY p.proname) AS value
FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND 'work_mem=32MB' = ANY (p.proconfig)
UNION ALL SELECT 'bina data GIN indexes left', count(*)::text FROM pg_indexes WHERE schemaname = 'public' AND indexname LIKE 'bina\_%\_data_gin'
UNION ALL SELECT 'sync runs (oldest)', count(*)::text || ' (' || COALESCE(min(received_at)::text, '-') || ')' FROM public.bina_sync_runs
UNION ALL SELECT 'sync table runs', count(*)::text FROM public.bina_sync_table_runs
UNION ALL SELECT 'sync log (oldest)', count(*)::text || ' (' || COALESCE(min(created_at)::text, '-') || ')' FROM public.bina_sync_log
UNION ALL SELECT 'latest table runs (one per source table)', count(*)::text FROM public.mart_bina_latest_table_runs
UNION ALL SELECT 'freshness: newest table sync', max(last_table_sync_at)::text FROM public.mart_bina_metric_trust
UNION ALL SELECT 'bina_dashboard_explain exists', (to_regclass('public.bina_dashboard_explain') IS NOT NULL)::text;


-- =============================================================================================================
-- Sales feed bundle (deploy-2026-12-14-salesfeed.sql, migration 20261214100000_sales_feed_profile_once.sql).
-- Same rules: SELECT / EXPLAIN only, one PART at a time. Parts 18-19 before AND after the deploy; 20-21 after.
-- Numbers in brackets: local copy with production volumes (21k activities, 30k invoices, 2.6k clients), work_mem
-- 2184kB, page + count in one statement, before -> after. The client list (mart_sales_client_activity_scoped) is
-- PART 11 above [after this bundle: 3.4 s, 6.4k buffers, 292k temp blocks -> 79 ms, 3.2k buffers, 0 temp].
-- =============================================================================================================

-- PART 18. Activity feed as PostgREST sends it (page of 50 + exact count, last 30 days, team scope).
-- [3.1 s, 8.8k buffers, 5.5k temp blocks -> 79 ms, 2.3k buffers, 0 temp]
EXPLAIN (ANALYZE, BUFFERS)
WITH pgrst_source AS (
  SELECT id, sales_user_id, event_type, event_at, salesperson, customer_name, customer_code, local_client_id, client_ref,
  contact_person, contact_occurred, raw_note, ai_summary, ai_next_action, next_action_date, estimated_revenue, actual_revenue,
  currency, status, source, customer_group, account_manager, account_manager_sales_user_id, created_at, updated_at,
  metadata->>'quickOutcome' AS quick_outcome
  FROM public.mart_sales_activity_scoped
  WHERE event_at >= now() - interval '30 days' AND event_at <= now()
  ORDER BY event_at DESC, created_at DESC LIMIT 50 OFFSET 0)
SELECT (SELECT pg_catalog.count(*) FROM (SELECT 1 FROM public.mart_sales_activity_scoped
          WHERE event_at >= now() - interval '30 days' AND event_at <= now()) _c) AS total_result_set,
  pg_catalog.count(_t) AS page_total, coalesce(json_agg(_t), '[]')::text AS body
FROM (SELECT * FROM pgrst_source) _t;

-- PART 19. "My customers" feed of the rep who owns the most clients (page of 50 + exact count, last 30 days).
-- [3.1 s, 8.7k buffers, 5.5k temp blocks -> 135 ms, 4.0k buffers, 0 temp]
EXPLAIN (ANALYZE, BUFFERS)
WITH pgrst_source AS (
  SELECT id, sales_user_id, event_type, event_at, salesperson, customer_name, customer_code, local_client_id, client_ref,
  contact_person, contact_occurred, raw_note, ai_summary, ai_next_action, next_action_date, estimated_revenue, actual_revenue,
  currency, status, source, customer_group, account_manager, account_manager_sales_user_id, created_at, updated_at,
  metadata->>'quickOutcome' AS quick_outcome
  FROM public.mart_sales_activity_scoped
  WHERE account_manager_sales_user_id = (SELECT a.sales_user_id FROM public.sales_account_assignments a WHERE a.valid_to IS NULL AND a.sales_user_id IS NOT NULL
   GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 1)
    AND event_at >= now() - interval '30 days'
  ORDER BY event_at DESC, created_at DESC LIMIT 50 OFFSET 0)
SELECT (SELECT pg_catalog.count(*) FROM (SELECT 1 FROM public.mart_sales_activity_scoped
          WHERE account_manager_sales_user_id = (SELECT a.sales_user_id FROM public.sales_account_assignments a WHERE a.valid_to IS NULL AND a.sales_user_id IS NOT NULL
   GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 1)
            AND event_at >= now() - interval '30 days') _c) AS total_result_set,
  pg_catalog.count(_t) AS page_total, coalesce(json_agg(_t), '[]')::text AS body
FROM (SELECT * FROM pgrst_source) _t;

-- PART 20. After the deploy: the new objects, their settings and who may use them. Expect: two functions, both
-- SECURITY DEFINER with work_mem=32MB; service_role true, anon/authenticated false everywhere.
SELECT p.proname AS object, p.prosecdef AS security_definer, array_to_string(p.proconfig, ' ') AS settings,
  has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated
FROM pg_proc p
WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('sales_client_profile_rows', 'sales_client_activity_rows')
UNION ALL
SELECT c.relname, NULL, NULL,
  has_table_privilege('service_role', c.oid, 'SELECT'), has_table_privilege('anon', c.oid, 'SELECT'),
  has_table_privilege('authenticated', c.oid, 'SELECT')
FROM pg_class c
WHERE c.relnamespace = 'public'::regnamespace AND c.relname IN ('mart_sales_activity_client_ref', 'mart_sales_client_profile',
  'mart_sales_client_touch_history', 'mart_sales_activity_scoped', 'mart_sales_client_activity_scoped')
ORDER BY 1;

-- PART 21. After the deploy: equality with the OLD definitions (inlined below exactly as production had them before
-- the deploy, read in the same statement: same snapshot, same now()). Every row must say 0 | 0.
-- The first five rows compare whole views (every row, every column); the feed rows compare pages in order (row number
-- + every column the feed reads). order_key_ties > 0 would mean activities share (event_at, created_at), whose
-- relative order PostgreSQL never fixes (old or new); then a page row may differ only inside such a tie.
-- Reads the old views once (they spill to temp at 2 MB, hence the local work_mem); ~2-5 s.
SET LOCAL work_mem = '64MB';
WITH
old_profile AS MATERIALIZED (
   WITH directory_rows AS (
           SELECT COALESCE(
                  CASE
                      WHEN d_1.customer_code IS NOT NULL THEN 'bina:'::text || d_1.customer_code::text
                      ELSE NULL::text
                  END,
                  CASE
                      WHEN d_1.local_client_id IS NOT NULL THEN 'local:'::text || d_1.local_client_id::text
                      ELSE NULL::text
                  END, d_1.client_ref) AS canonical_client_ref,
              d_1.client_ref,
              d_1.local_client_id,
              d_1.customer_code,
              d_1.customer_code_text,
              d_1.customer_name,
              d_1.customer_group,
              d_1.status,
              d_1.area,
              d_1.bookkeeping_no,
              d_1.tax_id,
              d_1.contact_person,
              d_1.phone,
              d_1.mobile,
              d_1.email,
              d_1.salesperson,
              d_1.opened_at,
              d_1.source,
              d_1.sync_status,
              d_1.source_filename,
              d_1.source_updated_at,
              d_1.imported_at,
              d_1.updated_at,
              lower(TRIM(BOTH FROM d_1.customer_name)) AS normalized_name,
                  CASE
                      WHEN d_1.source = 'bina_index'::text THEN 0
                      ELSE 1
                  END AS source_priority
             FROM mart_sales_client_directory d_1
          ), directory AS (
           SELECT DISTINCT ON (directory_rows.canonical_client_ref) directory_rows.canonical_client_ref AS client_ref,
              directory_rows.local_client_id,
              directory_rows.customer_code,
              directory_rows.customer_name,
              directory_rows.customer_group,
              directory_rows.status AS customer_status,
              directory_rows.area,
              directory_rows.bookkeeping_no,
              directory_rows.tax_id,
              directory_rows.contact_person,
              directory_rows.phone,
              directory_rows.mobile,
              directory_rows.email,
              directory_rows.salesperson AS directory_salesperson,
              directory_rows.opened_at,
              directory_rows.source AS directory_source,
              directory_rows.updated_at AS directory_updated_at,
              directory_rows.normalized_name
             FROM directory_rows
            ORDER BY directory_rows.canonical_client_ref, directory_rows.source_priority, directory_rows.updated_at DESC NULLS LAST
          ), activity_resolved AS (
           SELECT l.id,
              l.event_type,
              l.event_at,
              l.salesperson,
              l.customer_name,
              l.customer_code,
              l.contact_person,
              l.raw_note,
              l.ai_summary,
              l.ai_next_action,
              l.next_action_date,
              l.estimated_revenue,
              l.actual_revenue,
              l.currency,
              l.status,
              l.source,
              l.linked_bina_invoice_no,
              l.linked_bina_order_no,
              l.linked_bina_delivery_no,
              l.ai_confidence,
              l.metadata,
              l.created_at,
              l.updated_at,
              l.sales_user_id,
              l.portal_submitted_at,
              l.local_client_id,
              l.contact_occurred,
              l.last_edited_by_sales_user_id,
              COALESCE(matched.client_ref,
                  CASE
                      WHEN l.customer_code IS NOT NULL THEN 'bina:'::text || l.customer_code::text
                      ELSE NULL::text
                  END,
                  CASE
                      WHEN l.local_client_id IS NOT NULL THEN 'local:'::text || l.local_client_id::text
                      ELSE NULL::text
                  END, 'name:'::text || lower(TRIM(BOTH FROM l.customer_name))) AS client_ref
             FROM sales_activity_logs l
               LEFT JOIN LATERAL ( SELECT d_1.client_ref
                     FROM directory d_1
                    WHERE l.customer_code IS NOT NULL AND d_1.customer_code = l.customer_code OR l.local_client_id IS NOT NULL AND d_1.local_client_id = l.local_client_id OR l.customer_code IS NULL AND l.local_client_id IS NULL AND d_1.normalized_name = lower(TRIM(BOTH FROM l.customer_name)) AND 1 = (( SELECT count(*) AS count
                             FROM directory candidates
                            WHERE candidates.normalized_name = lower(TRIM(BOTH FROM l.customer_name))))
                    ORDER BY (d_1.customer_code = l.customer_code) DESC NULLS LAST, (d_1.local_client_id = l.local_client_id) DESC NULLS LAST, d_1.directory_updated_at DESC NULLS LAST
                   LIMIT 1) matched ON true
          ), activity_rollup AS (
           SELECT activity_resolved.client_ref,
              count(*) AS activity_count,
              max(activity_resolved.event_at) AS last_activity_at,
              (array_agg(activity_resolved.id ORDER BY activity_resolved.event_at DESC, activity_resolved.created_at DESC))[1] AS last_activity_id,
              (array_agg(activity_resolved.sales_user_id ORDER BY activity_resolved.event_at DESC, activity_resolved.created_at DESC) FILTER (WHERE activity_resolved.sales_user_id IS NOT NULL))[1] AS last_activity_sales_user_id,
              (array_agg(activity_resolved.salesperson ORDER BY activity_resolved.event_at DESC, activity_resolved.created_at DESC) FILTER (WHERE NULLIF(TRIM(BOTH FROM activity_resolved.salesperson), ''::text) IS NOT NULL))[1] AS last_activity_salesperson,
              (array_agg(activity_resolved.event_type ORDER BY activity_resolved.event_at DESC, activity_resolved.created_at DESC))[1] AS last_activity_type,
              (array_agg(activity_resolved.status ORDER BY activity_resolved.event_at DESC, activity_resolved.created_at DESC))[1] AS last_activity_status,
              min(activity_resolved.next_action_date) FILTER (WHERE (activity_resolved.status = ANY (ARRAY['new'::text, 'open'::text, 'follow_up'::text])) AND activity_resolved.next_action_date IS NOT NULL) AS next_action_date,
              max(activity_resolved.event_at) FILTER (WHERE activity_resolved.contact_occurred IS TRUE OR activity_resolved.contact_occurred IS NULL AND (activity_resolved.event_type = ANY (ARRAY['meeting'::text, 'call'::text, 'sale'::text, 'follow_up'::text]))) AS last_human_contact_at,
              (array_agg(
                  CASE
                      WHEN activity_resolved.contact_occurred IS TRUE THEN 'exact'::text
                      ELSE 'inferred'::text
                  END ORDER BY activity_resolved.event_at DESC, activity_resolved.created_at DESC) FILTER (WHERE activity_resolved.contact_occurred IS TRUE OR activity_resolved.contact_occurred IS NULL AND (activity_resolved.event_type = ANY (ARRAY['meeting'::text, 'call'::text, 'sale'::text, 'follow_up'::text]))))[1] AS last_human_contact_confidence,
              max(activity_resolved.updated_at) AS activity_freshness_at
             FROM activity_resolved
            GROUP BY activity_resolved.client_ref
          ), unique_invoice_names AS (
           SELECT directory.normalized_name,
              min(directory.client_ref) AS client_ref
             FROM directory
            GROUP BY directory.normalized_name
           HAVING count(*) = 1
          ), invoice_resolved AS (
           SELECT COALESCE(
                  CASE
                      WHEN s.customer_code IS NOT NULL THEN 'bina:'::text || s.customer_code::text
                      ELSE NULL::text
                  END, matched.client_ref, 'name:'::text || lower(TRIM(BOTH FROM s.customer_name))) AS client_ref,
              s.invoice_at,
              s.synced_at
             FROM mart_bina_sales_status s
               LEFT JOIN unique_invoice_names matched ON s.customer_code IS NULL AND matched.normalized_name = lower(TRIM(BOTH FROM s.customer_name))
            WHERE s.customer_code IS NOT NULL OR NULLIF(TRIM(BOTH FROM s.customer_name), ''::text) IS NOT NULL
          ), invoice_rollup AS (
           SELECT invoice_resolved.client_ref,
              count(*) AS invoice_count,
              max(invoice_resolved.invoice_at) AS last_invoice_at,
              max(invoice_resolved.synced_at) AS invoice_freshness_at
             FROM invoice_resolved
            GROUP BY invoice_resolved.client_ref
          ), client_universe AS (
           SELECT directory.client_ref
             FROM directory
          UNION
           SELECT activity_rollup.client_ref
             FROM activity_rollup
          UNION
           SELECT invoice_rollup.client_ref
             FROM invoice_rollup
          )
   SELECT u.client_ref,
      d.local_client_id,
      d.customer_code,
      COALESCE(d.customer_name, ( SELECT ar.customer_name
             FROM activity_resolved ar
            WHERE ar.client_ref = u.client_ref
            ORDER BY ar.event_at DESC, ar.created_at DESC
           LIMIT 1), u.client_ref) AS customer_name,
      d.customer_group,
      d.customer_status,
      d.area,
      d.bookkeeping_no,
      d.tax_id,
      d.contact_person,
      d.phone,
      d.mobile,
      d.email,
      d.opened_at,
      d.directory_source,
      a.sales_user_id AS account_manager_sales_user_id,
      COALESCE(a.account_manager_name, d.directory_salesperson) AS account_manager,
      COALESCE(a.ownership_source, d.directory_source, 'missing'::text) AS ownership_source,
          CASE
              WHEN a.id IS NOT NULL THEN a.ownership_confidence
              WHEN NULLIF(TRIM(BOTH FROM d.directory_salesperson), ''::text) IS NOT NULL THEN 'inferred'::text
              ELSE 'missing_data'::text
          END AS ownership_confidence,
      r.last_activity_id,
      r.last_activity_at,
      r.last_activity_sales_user_id,
      r.last_activity_salesperson,
      r.last_activity_type,
      r.last_activity_status,
      r.next_action_date,
      COALESCE(r.activity_count, 0::bigint) AS activity_count,
      r.last_human_contact_at,
          CASE
              WHEN r.last_human_contact_at IS NOT NULL THEN 'contacted'::text
              ELSE 'unknown_before_crm_rollout'::text
          END AS contact_state,
          CASE
              WHEN r.last_human_contact_at IS NULL THEN 'unknown'::text
              WHEN r.last_human_contact_at >= (now() - '90 days'::interval) THEN 'active'::text
              WHEN r.last_human_contact_at >= (now() - '180 days'::interval) THEN 'attention'::text
              ELSE 'dormant'::text
          END AS dormancy_bucket,
          CASE
              WHEN r.last_human_contact_at IS NULL THEN NULL::integer
              ELSE GREATEST(0, now()::date - r.last_human_contact_at::date)
          END AS days_since_last_human_contact,
      COALESCE(i.invoice_count, 0::bigint) AS current_invoice_row_count,
      i.last_invoice_at,
      GREATEST(r.last_activity_at, i.last_invoice_at) AS last_commercial_activity_at,
      'gestelit_only'::text AS contact_coverage_scope,
      false AS is_complete_contact_history,
      COALESCE(r.last_human_contact_confidence, 'missing_data'::text) AS contact_confidence,
      'היסטוריית הפניות מבוססת על דיווחי גסטליט בלבד; טרם סונכרנה היסטוריית CRM מלאה מ-BINA'::text AS coverage_note,
      GREATEST(d.directory_updated_at, r.activity_freshness_at, i.invoice_freshness_at) AS data_freshness_at
     FROM client_universe u
       LEFT JOIN directory d ON d.client_ref = u.client_ref
       LEFT JOIN sales_account_assignments a ON a.client_ref = u.client_ref AND a.valid_to IS NULL
       LEFT JOIN activity_rollup r ON r.client_ref = u.client_ref
       LEFT JOIN invoice_rollup i ON i.client_ref = u.client_ref
),
old_touch AS MATERIALIZED (
   WITH directory AS (
           SELECT DISTINCT ON (rows.canonical_client_ref) rows.canonical_client_ref AS client_ref,
              rows.local_client_id,
              rows.customer_code,
              lower(TRIM(BOTH FROM rows.customer_name)) AS normalized_name,
              rows.updated_at
             FROM ( SELECT COALESCE(
                          CASE
                              WHEN d.customer_code IS NOT NULL THEN 'bina:'::text || d.customer_code::text
                              ELSE NULL::text
                          END,
                          CASE
                              WHEN d.local_client_id IS NOT NULL THEN 'local:'::text || d.local_client_id::text
                              ELSE NULL::text
                          END, d.client_ref) AS canonical_client_ref,
                      d.client_ref,
                      d.local_client_id,
                      d.customer_code,
                      d.customer_code_text,
                      d.customer_name,
                      d.customer_group,
                      d.status,
                      d.area,
                      d.bookkeeping_no,
                      d.tax_id,
                      d.contact_person,
                      d.phone,
                      d.mobile,
                      d.email,
                      d.salesperson,
                      d.opened_at,
                      d.source,
                      d.sync_status,
                      d.source_filename,
                      d.source_updated_at,
                      d.imported_at,
                      d.updated_at
                     FROM mart_sales_client_directory d) rows
            ORDER BY rows.canonical_client_ref, rows.updated_at DESC NULLS LAST
          ), resolved AS (
           SELECT l.id,
              l.event_type,
              l.event_at,
              l.salesperson,
              l.customer_name,
              l.customer_code,
              l.contact_person,
              l.raw_note,
              l.ai_summary,
              l.ai_next_action,
              l.next_action_date,
              l.estimated_revenue,
              l.actual_revenue,
              l.currency,
              l.status,
              l.source,
              l.linked_bina_invoice_no,
              l.linked_bina_order_no,
              l.linked_bina_delivery_no,
              l.ai_confidence,
              l.metadata,
              l.created_at,
              l.updated_at,
              l.sales_user_id,
              l.portal_submitted_at,
              l.local_client_id,
              l.contact_occurred,
              COALESCE(matched.client_ref,
                  CASE
                      WHEN l.customer_code IS NOT NULL THEN 'bina:'::text || l.customer_code::text
                      ELSE NULL::text
                  END,
                  CASE
                      WHEN l.local_client_id IS NOT NULL THEN 'local:'::text || l.local_client_id::text
                      ELSE NULL::text
                  END, 'name:'::text || lower(TRIM(BOTH FROM l.customer_name))) AS client_ref
             FROM sales_activity_logs l
               LEFT JOIN LATERAL ( SELECT d.client_ref
                     FROM directory d
                    WHERE l.customer_code IS NOT NULL AND d.customer_code = l.customer_code OR l.local_client_id IS NOT NULL AND d.local_client_id = l.local_client_id OR l.customer_code IS NULL AND l.local_client_id IS NULL AND d.normalized_name = lower(TRIM(BOTH FROM l.customer_name)) AND 1 = (( SELECT count(*) AS count
                             FROM directory candidates
                            WHERE candidates.normalized_name = lower(TRIM(BOTH FROM l.customer_name))))
                    ORDER BY (d.customer_code = l.customer_code) DESC NULLS LAST, (d.local_client_id = l.local_client_id) DESC NULLS LAST, d.updated_at DESC NULLS LAST
                   LIMIT 1) matched ON true
          )
   SELECT r.id AS activity_id,
      r.client_ref,
      r.customer_code,
      r.local_client_id,
      r.customer_name,
      p.account_manager_sales_user_id,
      p.account_manager,
      p.ownership_source,
      p.ownership_confidence,
      r.sales_user_id AS activity_sales_user_id,
      r.salesperson AS activity_salesperson,
      r.event_type,
      r.event_at,
      r.status,
      r.contact_person,
      r.raw_note,
      r.ai_summary,
      r.ai_next_action,
      r.next_action_date,
      r.estimated_revenue,
      r.actual_revenue,
      r.currency,
      r.source,
      r.contact_occurred,
      r.contact_occurred IS TRUE OR r.contact_occurred IS NULL AND (r.event_type = ANY (ARRAY['meeting'::text, 'call'::text, 'sale'::text, 'follow_up'::text])) AS is_human_touch,
          CASE
              WHEN r.contact_occurred IS TRUE THEN 'exact'::text
              WHEN r.contact_occurred IS NULL AND (r.event_type = ANY (ARRAY['meeting'::text, 'call'::text, 'sale'::text, 'follow_up'::text])) THEN 'inferred'::text
              ELSE 'missing_data'::text
          END AS touch_confidence,
      'gestelit_only'::text AS coverage_scope,
      false AS is_complete_contact_history,
      r.created_at,
      r.updated_at
     FROM resolved r
       LEFT JOIN old_profile p ON p.client_ref = r.client_ref
),
old_scoped AS MATERIALIZED (
   SELECT h.activity_id AS id,
      h.activity_sales_user_id AS sales_user_id,
      h.event_type,
      h.event_at,
      h.activity_salesperson AS salesperson,
      h.customer_name,
      h.customer_code,
      h.local_client_id,
      h.contact_person,
      h.raw_note,
      h.ai_summary,
      h.ai_next_action,
      h.next_action_date,
      h.estimated_revenue,
      h.actual_revenue,
      h.currency,
      h.status,
      h.source,
      h.contact_occurred,
      h.is_human_touch,
      h.touch_confidence,
      l.portal_submitted_at,
      l.linked_bina_invoice_no,
      l.linked_bina_order_no,
      l.linked_bina_delivery_no,
      l.ai_confidence,
      l.metadata,
      p.customer_group,
      p.area,
      h.client_ref AS client_key,
      h.client_ref,
      h.account_manager_sales_user_id,
      h.account_manager,
      h.ownership_source,
      h.ownership_confidence,
      p.dormancy_bucket,
      h.coverage_scope,
      h.is_complete_contact_history,
      h.created_at,
      h.updated_at
     FROM old_touch h
       JOIN sales_activity_logs l ON l.id = h.activity_id
       LEFT JOIN old_profile p ON p.client_ref = h.client_ref
),
old_clients AS MATERIALIZED (
   WITH activity_money AS (
           SELECT old_touch.client_ref,
              COALESCE(sum(old_touch.estimated_revenue) FILTER (WHERE old_touch.status = ANY (ARRAY['new'::text, 'open'::text, 'follow_up'::text])), 0::numeric) AS estimated_pipeline,
              COALESCE(sum(old_touch.actual_revenue) FILTER (WHERE old_touch.status = 'won'::text), 0::numeric) AS won_revenue
             FROM old_touch
            GROUP BY old_touch.client_ref
          ), invoice_money AS (
           SELECT p_1.client_ref,
              COALESCE(sum(s.total_amount), 0::numeric) AS invoice_revenue
             FROM old_profile p_1
               JOIN mart_bina_sales_status s ON
                  CASE
                      WHEN s.customer_code IS NOT NULL THEN 'c:'::text || s.customer_code::text
                      ELSE 'n:'::text || lower(TRIM(BOTH FROM s.customer_name))
                  END =
                  CASE
                      WHEN p_1.customer_code IS NOT NULL THEN 'c:'::text || p_1.customer_code::text
                      ELSE 'n:'::text || lower(TRIM(BOTH FROM p_1.customer_name))
                  END
            GROUP BY p_1.client_ref
          )
   SELECT p.customer_code,
      p.customer_name,
      p.current_invoice_row_count::integer AS invoice_count,
      COALESCE(i.invoice_revenue, 0::numeric) AS invoice_revenue,
      p.last_invoice_at,
      p.activity_count::integer AS activity_count,
      COALESCE(a.estimated_pipeline, 0::numeric) AS estimated_pipeline,
      p.last_activity_at,
      p.account_manager AS salesperson,
      p.customer_group,
      p.customer_status,
      p.bookkeeping_no,
      p.opened_at,
      COALESCE(p.directory_source,
          CASE
              WHEN p.activity_count > 0 THEN 'manual_activity'::text
              ELSE 'bina'::text
          END) AS name_source,
      COALESCE(i.invoice_revenue, 0::numeric) + COALESCE(a.estimated_pipeline, 0::numeric) + COALESCE(a.won_revenue, 0::numeric) + p.activity_count::numeric * 1000::numeric + p.current_invoice_row_count::numeric * 250::numeric AS combined_score,
      p.local_client_id,
      p.contact_person
     FROM old_profile p
       LEFT JOIN activity_money a ON a.client_ref = p.client_ref
       LEFT JOIN invoice_money i ON i.client_ref = p.client_ref
),
rep AS MATERIALIZED (SELECT (SELECT a.sales_user_id FROM public.sales_account_assignments a WHERE a.valid_to IS NULL AND a.sales_user_id IS NOT NULL
   GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 1) AS id),
new_scoped AS MATERIALIZED (SELECT * FROM public.mart_sales_activity_scoped)
SELECT 'mart_sales_client_profile (all rows)' AS object,
  (SELECT count(*) FROM (SELECT * FROM old_profile EXCEPT ALL SELECT * FROM public.mart_sales_client_profile) x) AS only_old,
  (SELECT count(*) FROM (SELECT * FROM public.mart_sales_client_profile EXCEPT ALL SELECT * FROM old_profile) x) AS only_new
UNION ALL SELECT 'mart_sales_client_touch_history (all rows)',
  (SELECT count(*) FROM (SELECT * FROM old_touch EXCEPT ALL SELECT * FROM public.mart_sales_client_touch_history) x),
  (SELECT count(*) FROM (SELECT * FROM public.mart_sales_client_touch_history EXCEPT ALL SELECT * FROM old_touch) x)
UNION ALL SELECT 'mart_sales_activity_scoped (all rows)',
  (SELECT count(*) FROM (SELECT * FROM old_scoped EXCEPT ALL SELECT * FROM new_scoped) x),
  (SELECT count(*) FROM (SELECT * FROM new_scoped EXCEPT ALL SELECT * FROM old_scoped) x)
UNION ALL SELECT 'mart_sales_client_activity_scoped (all rows)',
  (SELECT count(*) FROM (SELECT * FROM old_clients EXCEPT ALL SELECT * FROM public.mart_sales_client_activity_scoped) x),
  (SELECT count(*) FROM (SELECT * FROM public.mart_sales_client_activity_scoped EXCEPT ALL SELECT * FROM old_clients) x)
UNION ALL SELECT 'client list top 20 by combined_score (scores in order)',
  (SELECT count(*) FROM (SELECT row_number() OVER (ORDER BY combined_score DESC), combined_score FROM (SELECT combined_score FROM old_clients ORDER BY combined_score DESC LIMIT 20) a
     EXCEPT ALL SELECT row_number() OVER (ORDER BY combined_score DESC), combined_score FROM (SELECT combined_score FROM public.mart_sales_client_activity_scoped ORDER BY combined_score DESC LIMIT 20) b) x),
  (SELECT count(*) FROM (SELECT row_number() OVER (ORDER BY combined_score DESC), combined_score FROM (SELECT combined_score FROM public.mart_sales_client_activity_scoped ORDER BY combined_score DESC LIMIT 20) b
     EXCEPT ALL SELECT row_number() OVER (ORDER BY combined_score DESC), combined_score FROM (SELECT combined_score FROM old_clients ORDER BY combined_score DESC LIMIT 20) a) x)
UNION ALL SELECT 'feed 30d newest, pages 1-3 in order',
  (SELECT count(*) FROM (SELECT rn, x.* FROM (SELECT row_number() OVER (ORDER BY event_at DESC, created_at DESC) rn, * FROM (SELECT * FROM old_scoped WHERE event_at >= now() - interval '30 days' AND event_at <= now() ORDER BY event_at DESC, created_at DESC LIMIT 150) o) x
     EXCEPT ALL SELECT rn, y.* FROM (SELECT row_number() OVER (ORDER BY event_at DESC, created_at DESC) rn, * FROM (SELECT * FROM public.mart_sales_activity_scoped WHERE event_at >= now() - interval '30 days' AND event_at <= now() ORDER BY event_at DESC, created_at DESC LIMIT 150) n) y) z),
  (SELECT count(*) FROM (SELECT rn, y.* FROM (SELECT row_number() OVER (ORDER BY event_at DESC, created_at DESC) rn, * FROM (SELECT * FROM public.mart_sales_activity_scoped WHERE event_at >= now() - interval '30 days' AND event_at <= now() ORDER BY event_at DESC, created_at DESC LIMIT 150) n) y
     EXCEPT ALL SELECT rn, x.* FROM (SELECT row_number() OVER (ORDER BY event_at DESC, created_at DESC) rn, * FROM (SELECT * FROM old_scoped WHERE event_at >= now() - interval '30 days' AND event_at <= now() ORDER BY event_at DESC, created_at DESC LIMIT 150) o) x) z)
UNION ALL SELECT 'feed my_customers (top rep) all time, pages 1-3 in order',
  (SELECT count(*) FROM (SELECT rn, x.* FROM (SELECT row_number() OVER (ORDER BY event_at DESC, created_at DESC) rn, * FROM (SELECT * FROM old_scoped WHERE account_manager_sales_user_id = (SELECT id FROM rep) ORDER BY event_at DESC, created_at DESC LIMIT 150) o) x
     EXCEPT ALL SELECT rn, y.* FROM (SELECT row_number() OVER (ORDER BY event_at DESC, created_at DESC) rn, * FROM (SELECT * FROM public.mart_sales_activity_scoped WHERE account_manager_sales_user_id = (SELECT id FROM rep) ORDER BY event_at DESC, created_at DESC LIMIT 150) n) y) z),
  (SELECT count(*) FROM (SELECT rn, y.* FROM (SELECT row_number() OVER (ORDER BY event_at DESC, created_at DESC) rn, * FROM (SELECT * FROM public.mart_sales_activity_scoped WHERE account_manager_sales_user_id = (SELECT id FROM rep) ORDER BY event_at DESC, created_at DESC LIMIT 150) n) y
     EXCEPT ALL SELECT rn, x.* FROM (SELECT row_number() OVER (ORDER BY event_at DESC, created_at DESC) rn, * FROM (SELECT * FROM old_scoped WHERE account_manager_sales_user_id = (SELECT id FROM rep) ORDER BY event_at DESC, created_at DESC LIMIT 150) o) x) z)
UNION ALL SELECT 'my_customers rows per rep (count by owner)',
  (SELECT count(*) FROM (SELECT account_manager_sales_user_id, count(*) FROM old_scoped GROUP BY 1 EXCEPT ALL SELECT account_manager_sales_user_id, count(*) FROM new_scoped GROUP BY 1) x),
  (SELECT count(*) FROM (SELECT account_manager_sales_user_id, count(*) FROM new_scoped GROUP BY 1 EXCEPT ALL SELECT account_manager_sales_user_id, count(*) FROM old_scoped GROUP BY 1) x)
UNION ALL SELECT 'order_key_ties (activities sharing event_at + created_at; info, not a failure)',
  (SELECT count(*) - count(DISTINCT (event_at, created_at)) FROM public.sales_activity_logs), 0;
