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
