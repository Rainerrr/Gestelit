-- Snapshot of every changed object's output for the old-vs-new equivalence check. Replace :run_ with a run name first
-- (sed "s/:run_/before_/g"), run before and after the migration, then compare with equivalence.sql.
\set ON_ERROR_STOP 1
SET client_min_messages=warning;
DROP TABLE IF EXISTS gen.snap_:run_ltr, gen.snap_:run_trust, gen.snap_:run_pdc, gen.snap_:run_csa, gen.snap_:run_search, gen.snap_:run_rpc, gen.snap_:run_wo;
CREATE TABLE gen.snap_:run_ltr AS SELECT * FROM mart_bina_latest_table_runs;
CREATE TABLE gen.snap_:run_trust AS SELECT source_table,storage_table,domain,grain,key_columns,date_columns,supports_full_snapshot,known_gap,latest_status,sent_count,upserted_count,failed_count,source_min_key,source_max_key,source_min_date,source_max_date,last_table_sync_at,freshness_status,coverage_status,sync_scope,is_executive_truth,trust_note FROM mart_bina_metric_trust;
CREATE TABLE gen.snap_:run_pdc AS SELECT a.f, a.t, a.s, get_procurement_data_check(a.f, a.t, a.s) - 'generatedAt' AS out
  FROM (VALUES ('2025-12-01'::date,'2026-11-30'::date,''), ('2021-01-01','2026-11-30','למינציה'), ('2024-01-01','2024-12-31','דפוס'), ('2026-01-01','2026-12-10','ספק גל'), ('2026-01-01','2026-12-10','xyz-none'), ('2021-01-01','2026-12-10','למנציה')) a(f,t,s);
CREATE TABLE gen.snap_:run_csa AS SELECT * FROM mart_sales_client_activity_scoped;
CREATE TABLE gen.snap_:run_search AS SELECT q, (SELECT jsonb_agg(to_jsonb(x)) FROM search_sales_client_activity(q, 12) x) a, (SELECT jsonb_agg(to_jsonb(x)) FROM search_sales_client_activity_scoped(q, 12) x) b
  FROM unnest(ARRAY['דפוס אלון','גל','מור הפקות','', 'xyz']) q;
CREATE TABLE gen.snap_:run_rpc AS SELECT 'analysis' k, get_procurement_analysis('2026-01-01','2026-12-10','',NULL,NULL) v
 UNION ALL SELECT 'analysis5y', get_procurement_analysis('2021-01-01','2026-12-10','למינציה',NULL,NULL)
 UNION ALL SELECT 'summary', rpc_bina_dashboard_summary_v2('{}') #- '{metricTrust}' #- '{warnings}'
 UNION ALL SELECT 'prod', rpc_bina_production_dashboard('{"limit":1000}')
 UNION ALL SELECT 'admin', get_admin_dashboard('2026-11-01','2026-11-30','2026-10-01','2026-10-31');
CREATE TABLE gen.snap_:run_wo AS SELECT bina_id,work_order_id,link_status,bina_production_row_count,gestelit_planned_quantity FROM mart_bina_work_order_status ORDER BY received_at DESC NULLS LAST, work_order_id DESC NULLS LAST, bina_id LIMIT 50;
SELECT 'snap ok';
