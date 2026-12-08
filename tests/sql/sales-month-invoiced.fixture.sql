-- Fixture check for get_sales_month_invoiced (plan 1.5). Throwaway local database only; rolled back.
BEGIN;
INSERT INTO public.sales_users(id,email,full_name,password_hash,portal_role) VALUES
 ('00000000-0000-4000-8000-0000000000a1','rep-a@test.local','נציג א','x','sales'),
 ('00000000-0000-4000-8000-0000000000b1','rep-b@test.local','נציג ב','x','sales');
INSERT INTO public.sales_account_assignments(client_ref,customer_code,sales_user_id,account_manager_name,ownership_source,ownership_confidence) VALUES
 ('bina:9001',9001,'00000000-0000-4000-8000-0000000000a1','נציג א','manual','exact'),
 ('bina:9002',9002,'00000000-0000-4000-8000-0000000000b1','נציג ב','manual','exact');
INSERT INTO public.bina_projection_customer_invoice_headers(bina_id,invoice_no,customer_code,customer_name,invoice_at,total_amount,currency,synced_at) VALUES
 ('I-1',1,9001,'הבימה','2026-11-01 00:30:00+02',1000,'ILS',now()),   -- first minute of November, Israel time
 ('I-2',2,9001,'הבימה','2026-11-30 23:30:00+02',500.5,'ILS',now()),  -- last hour of November
 ('I-3',3,9001,'הבימה','2026-11-15 10:00:00+02',200,'USD',now()),
 ('I-4',4,9001,'הבימה','2026-12-01 00:10:00+02',9999,'ILS',now()),   -- December: excluded
 ('I-5',5,9002,'לקוח אחר','2026-11-10 10:00:00+02',7777,'ILS',now()), -- rep B customer: excluded for rep A
 ('I-6',6,9001,'הבימה','2026-11-20 10:00:00+02',NULL,'ILS',now());
DO $check$
DECLARE res jsonb;
BEGIN
  res := public.get_sales_month_invoiced('00000000-0000-4000-8000-0000000000a1','2026-11-17','personal');
  IF res->'rows' <> '[{"currency":"ILS","total_amount":1500.5,"invoice_count":3},{"currency":"USD","total_amount":200,"invoice_count":1}]'::jsonb
    THEN RAISE EXCEPTION 'rep A November wrong: %', res; END IF;
  IF (res->>'missing_amount_count')::int <> 1 OR res->>'basis' <> 'invoice_date' OR res->>'month' <> '2026-11' THEN RAISE EXCEPTION 'meta wrong: %', res; END IF;
  BEGIN
    PERFORM public.get_sales_month_invoiced('00000000-0000-4000-8000-0000000000a1','2026-11-01','team');
    RAISE EXCEPTION 'rep obtained team KPI';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'SALES_KPI_SCOPE_FORBIDDEN' THEN RAISE; END IF;
  END;
  RAISE NOTICE 'sales-month-invoiced fixture: OK';
END $check$;
ROLLBACK;
