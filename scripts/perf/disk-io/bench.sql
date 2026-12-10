-- usage: psql -v run=before -f bench.sql
\set ON_ERROR_STOP 1
SET client_min_messages = warning;
DELETE FROM gen.results WHERE run = :'run';
SELECT gen.measure(:'run', '01 wo_status link_status,synced_at order synced_at limit 5000 (old probe)',
  $q$SELECT link_status, synced_at FROM mart_bina_work_order_status ORDER BY synced_at DESC NULLS LAST LIMIT 5000$q$, 1);
SELECT gen.measure(:'run', '01b overview count link_status=at_risk',
  $q$SELECT count(*) FROM mart_bina_work_order_status WHERE link_status = 'at_risk'$q$, 2);
SELECT gen.measure(:'run', '11 wo_status page received_at desc limit 50',
  $q$SELECT bina_id,work_order_id,customer_name,customer_code,title,customer_order_ref,status_code,status_text,bina_quantity,created_at,received_at,due_at,synced_at,gestelit_job_id,gestelit_job_number,gestelit_due_date,gestelit_item_count,gestelit_planned_quantity,gestelit_completed_good,bina_production_row_count,link_status FROM mart_bina_work_order_status ORDER BY received_at DESC NULLS LAST, work_order_id DESC NULLS LAST, bina_id LIMIT 50$q$, 2);
SELECT gen.measure(:'run', '11b wo_status exact count',
  $q$SELECT count(*) FROM mart_bina_work_order_status$q$, 2);
SELECT gen.measure(:'run', '02 search_sales_client_activity',
  $q$SELECT * FROM search_sales_client_activity('דפוס אלון', 5)$q$, 2);
SELECT gen.measure(:'run', '02b search_sales_client_activity_scoped',
  $q$SELECT * FROM search_sales_client_activity_scoped('דפוס אלון', 5)$q$, 2);
SELECT gen.measure(:'run', '04 get_procurement_data_check 1y',
  $q$SELECT get_procurement_data_check('2025-12-01','2026-11-30','')$q$, 2);
SELECT gen.measure(:'run', '04b get_procurement_data_check search',
  $q$SELECT get_procurement_data_check('2021-01-01','2026-11-30','למינציה')$q$, 2);
SELECT gen.measure(:'run', '05 rpc_bina_production_dashboard',
  $q$SELECT rpc_bina_production_dashboard('{"limit":1000}')$q$, 2);
SELECT gen.measure(:'run', '05b rpc_bina_dashboard_summary_v2',
  $q$SELECT rpc_bina_dashboard_summary_v2('{}')$q$, 2);
SELECT gen.measure(:'run', '06 get_procurement_analysis ytd',
  $q$SELECT get_procurement_analysis('2026-01-01','2026-12-10','',NULL,NULL)$q$, 2);
SELECT gen.measure(:'run', '06b get_procurement_analysis 5y',
  $q$SELECT get_procurement_analysis('2021-01-01','2026-12-10','',NULL,NULL)$q$, 2);
SELECT gen.measure(:'run', '07 client_activity_scoped order combined_score limit 20',
  $q$SELECT * FROM mart_sales_client_activity_scoped ORDER BY combined_score DESC LIMIT 20$q$, 2);
SELECT gen.measure(:'run', '07b client_activity order combined_score limit 20',
  $q$SELECT * FROM mart_sales_client_activity ORDER BY combined_score DESC LIMIT 20 OFFSET 0$q$, 2);
SELECT gen.measure(:'run', '12 sales_customer_directory page + count',
  $q$SELECT * FROM sales_customer_directory ORDER BY customer_name, client_ref LIMIT 30$q$, 2);
SELECT gen.measure(:'run', '13 activity_scoped 30d page',
  $q$SELECT * FROM mart_sales_activity_scoped WHERE event_at >= now() - interval '30 days' ORDER BY event_at DESC, created_at DESC LIMIT 50$q$, 2);
SELECT gen.measure(:'run', '13b activity_scoped 30d exact count',
  $q$SELECT count(*) FROM mart_sales_activity_scoped WHERE event_at >= now() - interval '30 days'$q$, 2);
SELECT gen.measure(:'run', 'F1 metric_trust (freshness chip)',
  $q$SELECT * FROM mart_bina_metric_trust ORDER BY domain, source_table$q$, 2);
SELECT gen.measure(:'run', 'F2 sync_log latest 20',
  $q$SELECT * FROM bina_sync_log ORDER BY created_at DESC LIMIT 20$q$, 2);
SELECT gen.measure(:'run', 'F3 data_quality',
  $q$SELECT * FROM mart_bina_data_quality ORDER BY severity DESC, affected_count DESC$q$, 2);
SELECT gen.measure(:'run', 'F4 sync_health',
  $q$SELECT * FROM mart_bina_sync_health ORDER BY source_table$q$, 2);
SELECT gen.measure(:'run', 'D1 get_admin_dashboard',
  $q$SELECT get_admin_dashboard('2026-11-01','2026-11-30','2026-10-01','2026-10-31')$q$, 2);
SELECT run, label, ms, shared_hit, shared_read, temp_read, temp_written FROM gen.results WHERE run = :'run' ORDER BY label;
