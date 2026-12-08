-- Fixture check for mart_sales_job_status and the scoped sales_orders dataset (plan 1.2).
-- Run ONLY against a throwaway local database built by tools/migcheck.sh. Everything is rolled back.
--   psql -v ON_ERROR_STOP=1 -d <db> -f tests/sql/sales-job-status.fixture.sql
BEGIN;
INSERT INTO public.sales_users(id,email,full_name,password_hash,portal_role) VALUES
 ('00000000-0000-4000-8000-0000000000a1','rep-a@test.local','נציג א','x','sales'),
 ('00000000-0000-4000-8000-0000000000b1','rep-b@test.local','נציג ב','x','sales'),
 ('00000000-0000-4000-8000-0000000000c1','mgr@test.local','מנהלת','x','sales');
-- New sales users get the rep role automatically; the manager also gets the manager role.
INSERT INTO public.sales_user_roles(sales_user_id,role_key,valid_from) VALUES
 ('00000000-0000-4000-8000-0000000000c1','sales_manager',now()-interval '1 day');
INSERT INTO public.sales_account_assignments(client_ref,customer_code,sales_user_id,account_manager_name,ownership_source,ownership_confidence) VALUES
 ('bina:9001',9001,'00000000-0000-4000-8000-0000000000a1','נציג א','manual','exact'),
 ('bina:9002',9002,'00000000-0000-4000-8000-0000000000b1','נציג ב','manual','exact');
INSERT INTO public.bina_projection_work_orders(bina_id,work_order_id,customer_code,customer_name,title,status_text,quantity,received_at,due_at,synced_at) VALUES
 ('T-1',91001,9001,'הבימה','חוברת','12 . כריכה',250, now()-interval '5 days', now()-interval '2 days', now()),
 ('T-2',91002,9001,'הבימה','פלאייר','3 . דפוס',100, now()-interval '5 days', now(), now()),
 ('T-3',91003,9001,'הבימה','קטלוג','16 . נשלח',50, now()-interval '9 days', now()-interval '3 days', now()),
 ('T-4',91004,9001,'הבימה','כרזה','2 . הכנה',10, now()-interval '1 days', now()+interval '5 days', now()),
 ('T-5',91005,9001,'הבימה','מעטפות','5 . גימור',40, now()-interval '1 days', now()+interval '5 days', now()),
 ('T-6',91006,9002,'לקוח אחר','חוברת','12 . כריכה',70, now()-interval '1 days', now()-interval '1 days', now()),
 ('T-7',91007,9001,'הבימה','דגימה','בוטל',5, now()-interval '1 days', now()-interval '4 days', now()),
 ('T-8',91008,9001,'הבימה','הזמנה ישנה','9 . אריזה',5, now()-interval '20 days', now()-interval '10 days', now());
INSERT INTO public.bina_projection_deliveries(bina_id,delivery_no,work_order_id,customer_code,delivery_at,synced_at) VALUES
 ('D-8',7008,91008,9001,now()-interval '9 days',now());
INSERT INTO public.status_definitions(id,scope,label_he,machine_state) VALUES ('00000000-0000-4000-8000-00000000c0de','global','ייצור','production');
INSERT INTO public.stations(id,name,code) VALUES
 ('00000000-0000-4000-8000-0000000005a1','דפוס','T-PRESS'),('00000000-0000-4000-8000-0000000005a2','כריכה','T-BIND');
-- T-1 released via the audit and reported at the binding station; T-4 released, nothing reported; T-5 complete.
INSERT INTO public.jobs(id,job_number,customer_name) VALUES
 ('00000000-0000-4000-8000-00000000f001','G-91001','הבימה'),
 ('00000000-0000-4000-8000-00000000f004','91004','הבימה'),
 ('00000000-0000-4000-8000-00000000f005','91005','הבימה');
INSERT INTO public.bina_import_audit(bina_id,job_id,preview_hash,source_snapshot,route_snapshot) VALUES
 ('T-1','00000000-0000-4000-8000-00000000f001','h','{}','{}');
INSERT INTO public.job_items(id,job_id,name,planned_quantity) VALUES
 ('00000000-0000-4000-8000-00000000e001','00000000-0000-4000-8000-00000000f001','חוברת',250),
 ('00000000-0000-4000-8000-00000000e004','00000000-0000-4000-8000-00000000f004','כרזה',10),
 ('00000000-0000-4000-8000-00000000e005','00000000-0000-4000-8000-00000000f005','מעטפות',40);
INSERT INTO public.job_item_steps(id,job_item_id,station_id,position,is_terminal) VALUES
 ('00000000-0000-4000-8000-00000000d011','00000000-0000-4000-8000-00000000e001','00000000-0000-4000-8000-0000000005a1',1,false),
 ('00000000-0000-4000-8000-00000000d012','00000000-0000-4000-8000-00000000e001','00000000-0000-4000-8000-0000000005a2',2,true),
 ('00000000-0000-4000-8000-00000000d041','00000000-0000-4000-8000-00000000e004','00000000-0000-4000-8000-0000000005a1',1,true),
 ('00000000-0000-4000-8000-00000000d051','00000000-0000-4000-8000-00000000e005','00000000-0000-4000-8000-0000000005a2',1,true);
INSERT INTO public.wip_balances(job_item_id,job_item_step_id,good_reported,scrap_reported) VALUES
 ('00000000-0000-4000-8000-00000000e001','00000000-0000-4000-8000-00000000d011',250,0),
 ('00000000-0000-4000-8000-00000000e001','00000000-0000-4000-8000-00000000d012',120,0),
 ('00000000-0000-4000-8000-00000000e004','00000000-0000-4000-8000-00000000d041',0,0),
 ('00000000-0000-4000-8000-00000000e005','00000000-0000-4000-8000-00000000d051',40,0);
INSERT INTO public.job_item_progress(job_item_id,completed_good) VALUES
 ('00000000-0000-4000-8000-00000000e001',120),('00000000-0000-4000-8000-00000000e004',0),('00000000-0000-4000-8000-00000000e005',40);

DO $check$
DECLARE r record; n integer; res jsonb;
BEGIN
  SELECT * INTO r FROM public.mart_sales_job_status WHERE bina_id='T-1';
  IF r.floor_state <> 'in_production' OR r.floor_station <> 'כריכה' OR r.completed_good <> 120 OR r.planned_quantity <> 250
     OR NOT r.is_late OR r.is_due_today OR NOT r.is_open THEN RAISE EXCEPTION 'T-1 wrong: %', row_to_json(r); END IF;
  SELECT * INTO r FROM public.mart_sales_job_status WHERE bina_id='T-2';
  IF r.floor_state <> 'not_released' OR r.floor_station IS NOT NULL OR NOT r.is_due_today OR r.is_late THEN RAISE EXCEPTION 'T-2 wrong: %', row_to_json(r); END IF;
  SELECT * INTO r FROM public.mart_sales_job_status WHERE bina_id='T-3';
  IF r.floor_state <> 'shipped' OR r.is_open OR r.is_late THEN RAISE EXCEPTION 'T-3 wrong: %', row_to_json(r); END IF;
  SELECT * INTO r FROM public.mart_sales_job_status WHERE bina_id='T-4';
  IF r.floor_state <> 'released' OR r.floor_station <> 'דפוס' THEN RAISE EXCEPTION 'T-4 wrong: %', row_to_json(r); END IF;
  SELECT * INTO r FROM public.mart_sales_job_status WHERE bina_id='T-5';
  IF r.floor_state <> 'completed' OR NOT r.is_open THEN RAISE EXCEPTION 'T-5 wrong: %', row_to_json(r); END IF;
  SELECT * INTO r FROM public.mart_sales_job_status WHERE bina_id='T-7';
  IF r.floor_state <> 'cancelled' OR r.is_open OR r.is_late THEN RAISE EXCEPTION 'T-7 wrong: %', row_to_json(r); END IF;
  SELECT * INTO r FROM public.mart_sales_job_status WHERE bina_id='T-8';
  IF r.floor_state <> 'shipped' OR r.last_delivery_no <> 7008 OR r.is_open THEN RAISE EXCEPTION 'T-8 wrong: %', row_to_json(r); END IF;
  -- A released job with a later start date is 'scheduled', not 'released' (review fix 20261210201000).
  UPDATE public.jobs SET release_at = now() + interval '7 days' WHERE id = '00000000-0000-4000-8000-00000000f004';
  SELECT * INTO r FROM public.mart_sales_job_status WHERE bina_id='T-4';
  IF r.floor_state <> 'scheduled' OR r.release_at IS NULL OR NOT r.is_open THEN RAISE EXCEPTION 'T-4 scheduled wrong: %', row_to_json(r); END IF;
  -- From the start of the release day it is released again.
  UPDATE public.jobs SET release_at = now() - interval '1 minute' WHERE id = '00000000-0000-4000-8000-00000000f004';
  SELECT * INTO r FROM public.mart_sales_job_status WHERE bina_id='T-4';
  IF r.floor_state <> 'released' THEN RAISE EXCEPTION 'T-4 after release day wrong: %', row_to_json(r); END IF;
  UPDATE public.jobs SET release_at = NULL WHERE id = '00000000-0000-4000-8000-00000000f004';
  -- One row per order (no fan-out from joins).
  SELECT count(*) INTO n FROM public.mart_sales_job_status WHERE bina_id LIKE 'T-%';
  IF n <> 8 THEN RAISE EXCEPTION 'expected 8 rows, got %', n; END IF;

  -- Scoped AI dataset: rep A sees only own customer's orders, with floor columns.
  res := public.ai_query_sales_business('{"dataset":"sales_orders","columns":["work_order_id","customer_name","floor_state","floor_station","is_late"],"filters":[{"column":"customer_name","op":"contains","value":"ה"}],"limit":50}'::jsonb,
                                        '00000000-0000-4000-8000-0000000000a1','personal');
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(res->'rows') x WHERE x->>'customer_name' = 'לקוח אחר') THEN RAISE EXCEPTION 'rep A saw a foreign customer'; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(res->'rows') x WHERE x->>'work_order_id' = '91001' AND x->>'floor_station' = 'כריכה' AND (x->>'is_late')::boolean) THEN RAISE EXCEPTION 'rep A missing T-1 floor data: %', res; END IF;
  IF res->>'source' <> 'mart_sales_job_status' THEN RAISE EXCEPTION 'wrong source %', res->>'source'; END IF;
  -- A rep cannot request team scope.
  BEGIN
    PERFORM public.ai_query_sales_business('{"dataset":"sales_orders","columns":["work_order_id"]}'::jsonb,'00000000-0000-4000-8000-0000000000a1','team');
    RAISE EXCEPTION 'rep obtained team scope';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'AI_QUERY_SCOPE_FORBIDDEN' THEN RAISE; END IF;
  END;
  -- The manager sees both customers in team scope.
  res := public.ai_query_sales_business('{"dataset":"sales_orders","columns":["work_order_id"],"filters":[{"column":"work_order_id","op":"gte","value":91001},{"column":"work_order_id","op":"lte","value":91008}],"limit":50}'::jsonb,
                                        '00000000-0000-4000-8000-0000000000c1','team');
  IF jsonb_array_length(res->'rows') <> 8 THEN RAISE EXCEPTION 'manager team rows %', jsonb_array_length(res->'rows'); END IF;
  RAISE NOTICE 'sales-job-status fixture: OK';
END $check$;
ROLLBACK;
