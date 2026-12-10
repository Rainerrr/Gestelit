-- Functions and views that read the changed sales views, old vs new: run on a copy with the old views restored in
-- public (io_cmp: sales-old-views.sql with gen_old. -> public.) and on the migrated copy; every md5 must match.
SET work_mem = '64MB';
SELECT 'summary 1y', md5(get_sales_dashboard_summary('2025-12-11','2026-12-11',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL)::text)
UNION ALL SELECT 'summary rep3', md5(get_sales_dashboard_summary('2026-06-01','2026-12-11',(SELECT id FROM sales_users ORDER BY email LIMIT 1 OFFSET 3),NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL)::text)
UNION ALL SELECT 'filter options', md5(get_sales_dashboard_filter_options()::text)
UNION ALL SELECT 'user clients rep3', md5((SELECT string_agg(x::text, '|') FROM get_sales_user_clients((SELECT id FROM sales_users ORDER BY email LIMIT 1 OFFSET 3), NULL, 100) x))
UNION ALL SELECT 'user clients search', md5((SELECT string_agg(x::text, '|') FROM get_sales_user_clients((SELECT id FROM sales_users ORDER BY email LIMIT 1 OFFSET 3), 'מקומי', 100) x))
UNION ALL SELECT 'report rows 90d', md5((SELECT string_agg(x::text, '|') FROM get_sales_activity_report_rows('2026-09-01','2026-12-11',NULL,NULL,NULL,NULL,NULL,500,0) x))
UNION ALL SELECT 'search scoped', md5((SELECT string_agg(x::text, '|') FROM search_sales_client_activity_scoped('מקומי', 12) x))
UNION ALL SELECT 'dormancy view', md5((SELECT string_agg(x::text, '|' ORDER BY x::text) FROM mart_sales_client_dormancy x));
