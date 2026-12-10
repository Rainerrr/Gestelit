-- Run after migrations 20261210140000..20261210142000 (and 20261211120000+, which persist the lines) on a LOCAL or Supabase-branch copy only.
-- Self-contained synthetic fixtures (no production rows needed); always rolled back.
BEGIN;
INSERT INTO public.bina_heshsapakrashi(bina_id,data,synced_at) VALUES
 ('qa-p3-h1','{"MisparHeshSapak":"9101","ShnatAvoda":"2026","KodSapak":"990001","ShemSapak":"QA נוי","Tarik":"2026-02-10T00:00:00","MatbeaMatah":"ILS"}',now()),
 ('qa-p3-h2','{"MisparHeshSapak":"9102","ShnatAvoda":"2026","KodSapak":"990001","ShemSapak":"QA נוי","Tarik":"2026-05-03T00:00:00","MatbeaMatah":"ILS"}',now()),
 -- same invoice number as qa-p3-h1 but another supplier: must count as a separate invoice
 ('qa-p3-h3','{"MisparHeshSapak":"9101","ShnatAvoda":"2026","KodSapak":"990002","ShemSapak":"QA גטר","Tarik":"2026-03-15T00:00:00","MatbeaMatah":"ILS"}',now()),
 ('qa-p3-h4','{"MisparHeshSapak":"9107","ShnatAvoda":"2026","KodSapak":"990003","ShemSapak":"QA פרש","Tarik":"2026-04-01T00:00:00","MatbeaMatah":"ILS"}',now()),
 -- outside a from=2026-01-01 range
 ('qa-p3-h5','{"MisparHeshSapak":"9001","ShnatAvoda":"2025","KodSapak":"990001","ShemSapak":"QA נוי","Tarik":"2025-11-20T00:00:00","MatbeaMatah":"ILS"}',now());
INSERT INTO public.bina_heshsapaknigrar(bina_id,data,synced_at)
SELECT 'qa-p3-l'||n, jsonb_build_object('RecordID',-880000-n,'KodSug',inv,'ShnatAvoda',yr,'KodSapak',sup,'KodParit',code,'TeorParit',name,'Yehida',unit,'Kamut',qty,'Mhir',price,'Sahacol',amount),now()
FROM (VALUES
 (1,'9101','2026','990001','QA-LAM-M','QA למינציה מט',NULL,100,2,200),
 (2,'9101','2026','990001','QA-LAM-M','QA למינציה מט',NULL,50,2,100),
 (3,'9101','2026','990001','QA-LAM-M','QA למינציה מט',NULL,NULL,NULL,40),
 (4,'9102','2026','990001','QA-LAM-M','QA למינציה מט','מטר',10,3,30),
 (5,'9101','2026','990002','QA-LAM-M','QA למינציה מט',NULL,20,2,40),
 (6,'9101','2026','990002','QA-LAM-M','QA למינציה מט',NULL,30,2,60),
 (7,'9107','2026','990003','QA-LAM-G','QA למינציה מבריק',NULL,5,10,50),
 (8,'9101','2026','990001','','QA הערה',NULL,0,0,0),
 (9,'9001','2025','990001','QA-LAM-M','QA למינציה מט',NULL,70,2,140)
) AS x(n,inv,yr,sup,code,name,unit,qty,price,amount);
INSERT INTO public.supplier_roles(supplier_code,role,origin_region) VALUES (990003,'subcontractor','local'),(990001,'raw_material','local');
-- Since 20261211120000 the RPCs read the persisted lines: refresh them after the fixture writes.
SELECT public.refresh_procurement_invoice_lines();

CREATE TEMP TABLE qa_p3 AS SELECT
 public.get_procurement_analysis('2026-01-01','2026-12-31','QA למינציה מט') AS matte,
 public.get_procurement_analysis('2026-01-01','2026-12-31','QA למינציה',990001) AS noy,
 public.get_procurement_analysis('2026-01-01','2026-12-31','QA למינציה',NULL,'subcontractor') AS sub,
 public.get_procurement_analysis('2026-01-01','2026-12-31','QA למינציה',NULL,'unassigned') AS unassigned,
 public.get_procurement_data_check('2026-01-01','2026-12-31','QA למינציה') AS chk;
DO $test$ DECLARE r record; item jsonb; direct_invoices int; direct_lines int; g jsonb; BEGIN
 SELECT * INTO r FROM qa_p3;
 SELECT count(DISTINCT (invoice_no,work_year,supplier_code)),count(*) INTO direct_invoices,direct_lines
  FROM public.mart_procurement_invoice_lines WHERE item_code='QA-LAM-M' AND unit IS NULL AND invoice_at>='2026-01-01' AND invoice_at<'2027-01-01';
 -- items are grouped by item code, description, unit and currency (comparison rule)
 SELECT e INTO item FROM jsonb_array_elements(r.matte->'items') e WHERE e->>'item_code'='QA-LAM-M' AND e->>'unit' IS NULL;
 IF item IS NULL OR (item->>'invoice_count')::int<>direct_invoices OR direct_invoices<>2 THEN RAISE EXCEPTION 'invoice_count % <> direct SQL %',item,direct_invoices; END IF;
 IF (item->>'line_count')::int<>direct_lines OR direct_lines<>5 THEN RAISE EXCEPTION 'line_count % <> %',item,direct_lines; END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r.matte->'items') e WHERE e->>'item_code'='QA-LAM-M' AND e->>'unit'='מטר' AND (e->>'invoice_count')::int=1) THEN RAISE EXCEPTION 'unit group lost'; END IF;
 IF (item->>'unknown_quantity_lines')::int<>1 THEN RAISE EXCEPTION 'unknown quantity lines %',item; END IF;
 IF (r.matte->>'invoiceCount')::int<>3 OR r.matte->>'grainLabel'<>'חשבונית ספק' THEN RAISE EXCEPTION 'totals %',r.matte; END IF;
 -- G7: the item search returns every supplier of the item, named or not
 IF (SELECT count(*) FROM jsonb_array_elements(r.matte->'itemSuppliers') e WHERE e->>'item_code'='QA-LAM-M' AND e->>'unit' IS NULL)<>2 THEN RAISE EXCEPTION 'itemSuppliers %',r.matte->'itemSuppliers'; END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r.matte->'itemSuppliers') e WHERE e->>'supplier_code'='990002' AND e->>'unit' IS NULL AND (e->>'invoice_count')::int=1 AND (e->>'line_count')::int=2) THEN RAISE EXCEPTION 'getter row'; END IF;
 IF (r.noy->>'invoiceCount')::int<>2 OR (r.noy#>>'{filters,supplierCode}')::int<>990001 THEN RAISE EXCEPTION 'supplier filter %',r.noy; END IF;
 IF (r.sub->>'sourceRows')::int<>1 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r.sub->'suppliers') e WHERE e->>'supplier_role'='subcontractor') THEN RAISE EXCEPTION 'role filter %',r.sub; END IF;
 IF (r.unassigned->>'sourceRows')::int<>2 THEN RAISE EXCEPTION 'unassigned filter %',r.unassigned; END IF;
 -- data check: invoice grain equals direct SQL for the same filter
 SELECT e INTO g FROM jsonb_array_elements(r.chk->'grains') e WHERE e->>'grain'='supplier_invoice_line';
 IF (g->>'rows')::int<>7 OR (g#>>'{missing,unit,missing}')::int<>6 OR (g#>>'{missing,quantity,missing}')::int<>1 OR (g->>'firstDate')<>'2026-02-10' THEN RAISE EXCEPTION 'data check invoice grain %',g; END IF;
 SELECT e INTO g FROM jsonb_array_elements(r.chk->'grains') e WHERE e->>'grain'='goods_receipt_line';
 IF g->>'status'<>'synced_unmapped' OR g#>>'{missing,quantity,status}'<>'not_mapped' THEN RAISE EXCEPTION 'receipt lines must stay unmapped %',g; END IF;
 SELECT e INTO g FROM jsonb_array_elements(r.chk->'grains') e WHERE e->>'grain'='purchase_order_line';
 IF g->>'status'<>'not_synced' THEN RAISE EXCEPTION 'po grain %',g; END IF;
 IF has_function_privilege('anon','public.get_procurement_analysis(date,date,text,integer,text)','EXECUTE')
  OR has_function_privilege('authenticated','public.get_procurement_data_check(date,date,text)','EXECUTE')
  OR has_table_privilege('anon','public.supplier_roles','SELECT') THEN RAISE EXCEPTION 'unexpected public access'; END IF;
 IF EXISTS(SELECT 1 FROM pg_proc WHERE proname='get_procurement_analysis' AND pronargs=3) THEN RAISE EXCEPTION 'old overload still present'; END IF;
END $test$;
SELECT 'PASS: invoice_count equals direct SQL, unnamed suppliers listed, supplier and role filters, data check grains' AS result;
ROLLBACK;
