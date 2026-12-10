-- Gestelit production disk-IO check (read-only). Goes with deploy-2026-12-13-io.sql.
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
