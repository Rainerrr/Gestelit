-- B3/B6 (9 Dec 2026): persisted procurement lines + get_procurement_invoice_lines.
-- Run after migrations 20261211120000..20261211121000 on a LOCAL or Supabase-branch copy only.
-- Self-contained synthetic fixtures dated 2031 (no production rows in range); always rolled back.
BEGIN;
INSERT INTO public.bina_heshsapakrashi(bina_id,data,synced_at) VALUES
 ('qa-b3-h1','{"MisparHeshSapak":"7101","ShnatAvoda":"2031","KodSapak":"990101","ShemSapak":"QA ספק אלף","Tarik":"2031-02-10T00:00:00","MatbeaMatah":"ILS"}',now()),
 ('qa-b3-h2','{"MisparHeshSapak":"7102","ShnatAvoda":"2031","KodSapak":"990102","ShemSapak":"QA ספק בית","Tarik":"2031-05-03T00:00:00","MatbeaMatah":"ILS"}',now()),
 ('qa-b3-h3','{"MisparHeshSapak":"7103","ShnatAvoda":"2031","KodSapak":"990101","ShemSapak":"QA ספק אלף","Tarik":"2031-08-20T00:00:00","MatbeaMatah":"ILS"}',now()),
 -- two headers with one key: their lines are ambiguous and excluded (duplicate-header rule)
 ('qa-b3-h4','{"MisparHeshSapak":"7104","ShnatAvoda":"2031","KodSapak":"990103","ShemSapak":"QA ספק גימל","Tarik":"2031-09-01T00:00:00","MatbeaMatah":"ILS"}',now()),
 ('qa-b3-h5','{"MisparHeshSapak":"7104","ShnatAvoda":"2031","KodSapak":"990103","ShemSapak":"QA ספק גימל","Tarik":"2031-09-02T00:00:00","MatbeaMatah":"ILS"}',now());
INSERT INTO public.bina_heshsapaknigrar(bina_id,data,synced_at)
SELECT 'qa-b3-l'||n, jsonb_build_object('RecordID',-770000-n,'KodSug',inv,'ShnatAvoda','2031','KodSapak',sup,'KodParit',code,'TeorParit',name,'Yehida',unit,'Kamut',qty,'Mhir',price,'Sahacol',amount),now()
FROM (VALUES
 (1,'7101','990101','QA-KRT1','QA קרטן אפור',NULL,10,2,20),            -- spelling variant of קרטון
 (2,'7101','990101','QA-PAP1','QA נייר כרומו 130','גיליון',100,1,100),
 (3,'7102','990102','QA-PAP1','QA נייר כרומו 130','גיליון',50,1.2,60),
 (4,'7102','990102','','QA נייר הערה',NULL,0,0,0),                       -- annotation: excluded
 (5,'7103','990101','QA-LAM1','QA למינציה מט',NULL,5,10,50),
 (6,'7104','990103','QA-PAP1','QA נייר כפול',NULL,1,1,1),               -- duplicate header: excluded
 (7,'7103','990101','QA-PAP1','QA נייר כרומו 130','גיליון',-5,1,-5),    -- return
 (8,'7103','990101','QA_X%1','QA 100% מיוחד\',NULL,1,1,1)               -- LIKE metacharacters
) AS x(n,inv,sup,code,name,unit,qty,price,amount);
SELECT public.refresh_procurement_invoice_lines();

CREATE FUNCTION pg_temp.ref_procurement_analysis(date_from date, date_to date, search_text text DEFAULT ''::text, filter_supplier_code integer DEFAULT NULL::integer, filter_supplier_role text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
 SET statement_timeout TO '15s'
AS $function$
WITH matched AS MATERIALIZED (
 SELECT l.*,r.role AS supplier_role,r.origin_region
 FROM public.mart_procurement_invoice_lines l
 LEFT JOIN public.supplier_roles r ON r.supplier_code=l.supplier_code
 WHERE l.invoice_at>=date_from AND l.invoice_at<date_to+1
 AND date_from<=date_to AND date_to-date_from<=3660
 AND (COALESCE(search_text,'')='' OR strpos(lower(COALESCE(l.item_code,'')||' '||COALESCE(l.item_name,'')||' '||COALESCE(l.supplier_name,'')),lower(search_text))>0
      -- Hebrew-tolerant fallback: only when no line in the range matches the plain search.
      OR (public.he_key_contains(COALESCE(l.item_code,'')||'|'||COALESCE(l.item_name,'')||'|'||COALESCE(l.supplier_name,''),search_text)
          AND NOT EXISTS (SELECT 1 FROM public.mart_procurement_invoice_lines x
            WHERE x.invoice_at>=date_from AND x.invoice_at<date_to+1
            AND (filter_supplier_code IS NULL OR x.supplier_code=filter_supplier_code)
            AND strpos(lower(COALESCE(x.item_code,'')||' '||COALESCE(x.item_name,'')||' '||COALESCE(x.supplier_name,'')),lower(search_text))>0)))
 AND (filter_supplier_code IS NULL OR l.supplier_code=filter_supplier_code)
 AND (filter_supplier_role IS NULL
      OR (filter_supplier_role='unassigned' AND r.role IS NULL)
      OR r.role=filter_supplier_role)
), source AS MATERIALIZED (
 -- BINA mixes instruction lines into the invoice-detail table. Keep every
 -- coded item, quantity, price or amount; exclude only blank-code or underscore-placeholder zero-value
 -- annotations from purchasing calculations. Raw BINA copies are untouched.
 SELECT * FROM matched
 WHERE NULLIF(NULLIF(btrim(item_code),''),'_') IS NOT NULL
    OR COALESCE(quantity,0)<>0 OR COALESCE(unit_price,0)<>0 OR COALESCE(line_amount,0)<>0
), grouped AS (
 SELECT quarter,item_code,item_name,unit,currency,supplier_code,max(supplier_name) supplier_name,max(supplier_role) supplier_role,
 count(*) line_count,count(DISTINCT (invoice_no,work_year,supplier_code)) invoice_count,sum(quantity) quantity,sum(line_amount) line_amount,
 min(unit_price) FILTER(WHERE quantity>0 AND unit_price>0) min_unit_price,
 max(unit_price) FILTER(WHERE quantity>0 AND unit_price>0) max_unit_price,
 sum(unit_price*quantity) FILTER(WHERE quantity>0 AND unit_price>0)/nullif(sum(quantity) FILTER(WHERE quantity>0 AND unit_price>0),0) weighted_unit_price,
 min(synced_at) oldest_sync
 FROM source GROUP BY quarter,item_code,item_name,unit,currency,supplier_code
), items AS (
 SELECT item_code,item_name,unit,currency,
 count(DISTINCT (invoice_no,work_year,supplier_code)) invoice_count,count(*) line_count,
 sum(quantity) quantity,sum(line_amount) line_amount,count(DISTINCT supplier_code) supplier_count,
 count(*) FILTER(WHERE quantity IS NULL) unknown_quantity_lines,
 min(invoice_at)::date first_invoice_date,max(invoice_at)::date last_invoice_date
 FROM source GROUP BY item_code,item_name,unit,currency
), item_suppliers AS (
 SELECT item_code,item_name,unit,currency,supplier_code,max(supplier_name) supplier_name,max(supplier_role) supplier_role,
 count(DISTINCT (invoice_no,work_year,supplier_code)) invoice_count,count(*) line_count,
 sum(quantity) quantity,sum(line_amount) line_amount
 FROM source GROUP BY item_code,item_name,unit,currency,supplier_code
), suppliers AS (
 SELECT supplier_code,max(supplier_name) supplier_name,max(supplier_role) supplier_role,max(origin_region) origin_region,currency,
 count(DISTINCT (invoice_no,work_year)) invoice_count,count(*) line_count,sum(line_amount) line_amount
 FROM source GROUP BY supplier_code,currency
), forecast AS (
 SELECT item_code,item_name,unit,currency,sum(quantity) FILTER(WHERE quantity>0) purchased_quantity,
 sum(quantity) FILTER(WHERE quantity>0)*91.3125/nullif(date_to-date_from+1,0) quarterly_baseline,
 count(*) FILTER(WHERE quantity<0) return_lines,count(DISTINCT supplier_code) supplier_count
 FROM source GROUP BY item_code,item_name,unit,currency
)
SELECT jsonb_build_object('from',date_from,'to',date_to,'sourceRows',(SELECT count(*) FROM source),
 'invoiceCount',(SELECT count(DISTINCT (invoice_no,work_year,supplier_code)) FROM source),
 'grain','supplier_invoice_line','grainLabel','חשבונית ספק',
 'filters',jsonb_build_object('search',COALESCE(search_text,''),'searchKey',public.he_search_key(COALESCE(search_text,'')),'supplierCode',filter_supplier_code,'supplierRole',filter_supplier_role),
 'freshness',(SELECT min(synced_at) FROM source),'latestSync',(SELECT max(synced_at) FROM source),
 'quarters',COALESCE((SELECT jsonb_agg(to_jsonb(g)) FROM (SELECT * FROM grouped ORDER BY quarter DESC,(weighted_unit_price IS NULL),item_code,item_name,supplier_code LIMIT 1000) g),'[]'::jsonb),
 'quartersTruncated',(SELECT count(*)>1000 FROM grouped),
 'items',COALESCE((SELECT jsonb_agg(to_jsonb(i)) FROM (SELECT * FROM items ORDER BY line_amount DESC NULLS LAST,item_code,item_name LIMIT 500) i),'[]'::jsonb),
 'itemsTruncated',(SELECT count(*)>500 FROM items),
 'itemSuppliers',COALESCE((SELECT jsonb_agg(to_jsonb(s)) FROM (SELECT * FROM item_suppliers ORDER BY item_code,item_name,line_amount DESC NULLS LAST,supplier_code LIMIT 500) s),'[]'::jsonb),
 'itemSuppliersTruncated',(SELECT count(*)>500 FROM item_suppliers),
 'suppliers',COALESCE((SELECT jsonb_agg(to_jsonb(s)) FROM (SELECT * FROM suppliers ORDER BY line_amount DESC NULLS LAST LIMIT 500) s),'[]'::jsonb),
 'suppliersTruncated',(SELECT count(*)>500 FROM suppliers),
 'forecast',COALESCE((SELECT jsonb_agg(to_jsonb(f)) FROM (SELECT * FROM forecast ORDER BY purchased_quantity DESC NULLS LAST LIMIT 500) f),'[]'::jsonb),
 'forecastTruncated',(SELECT count(*)>500 FROM forecast),
 'coverage',jsonb_build_object('unknownUnitLines',(SELECT count(*) FROM source WHERE unit IS NULL),'unknownCurrencyLines',(SELECT count(*) FROM source WHERE currency='UNKNOWN'),
 'unknownQuantityLines',(SELECT count(*) FROM source WHERE quantity IS NULL),
 'unassignedRoleSuppliers',(SELECT count(DISTINCT supplier_code) FROM source WHERE supplier_role IS NULL),
 'matchedInvoiceLines',(SELECT count(*) FROM matched),
 'excludedNonFinancialLines',(SELECT count(*) FROM matched)-(SELECT count(*) FROM source),
 'excludedLineRule','blank_or_underscore_item_code_and_zero_or_missing_quantity_price_amount; retained_in_raw_source',
 'invoiceCountRule','distinct supplier invoice number + work year + supplier code; line_count counts invoice lines, not invoices',
 'source','supplier_invoice_lines_joined_by_invoice_year_supplier',
 'forecastMeaning','positive_purchase_quantity_per_day_times_91.3125_not_demand_or_order_recommendation',
 'comparisonRule','same_item_code_description_unit_currency_only; unknown unit/currency not comparable'));
$function$;

DO $test$ DECLARE r jsonb; s text; sup integer; diff bigint; BEGIN
 -- 1. persisted lines = the view, row for row
 SELECT count(*) INTO diff FROM (
  (SELECT bina_id,item_code,item_name,unit,quantity,unit_price,line_amount,currency,supplier_code,supplier_name,invoice_no,work_year,invoice_at,quarter,synced_at FROM public.mart_procurement_invoice_lines
   EXCEPT ALL SELECT bina_id,item_code,item_name,unit,quantity,unit_price,line_amount,currency,supplier_code,supplier_name,invoice_no,work_year,invoice_at,quarter,synced_at FROM public.mart_procurement_invoice_lines_mat)
  UNION ALL
  (SELECT bina_id,item_code,item_name,unit,quantity,unit_price,line_amount,currency,supplier_code,supplier_name,invoice_no,work_year,invoice_at,quarter,synced_at FROM public.mart_procurement_invoice_lines_mat
   EXCEPT ALL SELECT bina_id,item_code,item_name,unit,quantity,unit_price,line_amount,currency,supplier_code,supplier_name,invoice_no,work_year,invoice_at,quarter,synced_at FROM public.mart_procurement_invoice_lines)) d;
 IF diff<>0 THEN RAISE EXCEPTION 'persisted lines differ from the view: % rows',diff; END IF;

 -- 2. get_procurement_analysis on the persisted lines = the previous view-based function, byte for byte
 FOREACH s IN ARRAY ARRAY['','QA','QA נייר','QA קרטון','qa-pap1','QA_X%','a_x','100%','%','_','\','QA ספק','ספק אלף','QA למינציה מט','QA נייר כפול','QA הערה'] LOOP
  FOREACH sup IN ARRAY ARRAY[NULL,990101,990102]::integer[] LOOP
   IF public.get_procurement_analysis('2031-01-01','2031-12-31',s,sup) IS DISTINCT FROM pg_temp.ref_procurement_analysis('2031-01-01','2031-12-31',s,sup) THEN
    RAISE EXCEPTION 'analysis parity failed for search "%" supplier %',s,sup; END IF;
  END LOOP;
 END LOOP;
 IF public.get_procurement_analysis('2026-01-01','2026-12-31','נייר') IS DISTINCT FROM pg_temp.ref_procurement_analysis('2026-01-01','2026-12-31','נייר')
 OR public.get_procurement_analysis('2026-01-01','2026-12-31','QA',NULL,'unassigned') IS DISTINCT FROM pg_temp.ref_procurement_analysis('2026-01-01','2026-12-31','QA',NULL,'unassigned') THEN
  RAISE EXCEPTION 'analysis parity failed on 2026 data'; END IF;

 -- 3. lines: plain term, newest first, annotation and duplicate-header lines excluded
 r := public.get_procurement_invoice_lines('2031-01-01','2031-12-31',ARRAY['QA נייר']);
 IF (r->>'total_count')::int<>3 OR (r->>'truncated')::boolean OR jsonb_array_length(r->'lines')<>3 THEN RAISE EXCEPTION 'plain term: %',r; END IF;
 IF r#>>'{lines,0,invoice_no}'<>'7103' OR r#>>'{lines,1,invoice_no}'<>'7102' OR r#>>'{lines,2,invoice_no}'<>'7101' THEN RAISE EXCEPTION 'order: %',r; END IF;
 IF (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(r#>'{lines,0}') k)
    <>ARRAY['currency','invoice_at','invoice_no','item_code','item_name','line_amount','quantity','supplier_code','supplier_name','unit','unit_price'] THEN RAISE EXCEPTION 'line shape: %',r#>'{lines,0}'; END IF;
 IF (r#>>'{lines,1,unit_price}')::numeric<>1.2 OR r#>>'{lines,1,unit}'<>'גיליון' OR r#>>'{lines,1,currency}'<>'ILS' THEN RAISE EXCEPTION 'line values: %',r#>'{lines,1}'; END IF;

 -- 4. OR of terms; the Hebrew-tolerant key is a per-term fallback
 r := public.get_procurement_invoice_lines('2031-01-01','2031-12-31',ARRAY['QA נייר','QA למינציה']);
 IF (r->>'total_count')::int<>4 THEN RAISE EXCEPTION 'OR terms: %',r; END IF;
 r := public.get_procurement_invoice_lines('2031-01-01','2031-12-31',ARRAY['QA קרטון']);
 IF (r->>'total_count')::int<>1 OR r#>>'{lines,0,item_code}'<>'QA-KRT1' THEN RAISE EXCEPTION 'key fallback: %',r; END IF;
 r := public.get_procurement_invoice_lines('2031-01-01','2031-12-31',ARRAY['QA קרטון','QA נייר','',NULL]);
 IF (r->>'total_count')::int<>4 THEN RAISE EXCEPTION 'per-term fallback: %',r; END IF;
 IF (public.get_procurement_invoice_lines('2031-01-01','2031-12-31',ARRAY['QA_X%'])->>'total_count')::int<>1
 OR (public.get_procurement_invoice_lines('2031-01-01','2031-12-31',ARRAY['%'])->>'total_count')::int<>1
 OR (public.get_procurement_invoice_lines('2031-01-01','2031-12-31',ARRAY['\'])->>'total_count')::int<>1 THEN RAISE EXCEPTION 'LIKE metacharacters must match literally'; END IF;

 -- 5. supplier code, no terms, cap and invalid range
 r := public.get_procurement_invoice_lines('2031-01-01','2031-12-31',NULL,' 990102 ');
 IF (r->>'total_count')::int<>1 OR r#>>'{lines,0,item_code}'<>'QA-PAP1' THEN RAISE EXCEPTION 'supplier filter: %',r; END IF;
 IF (public.get_procurement_invoice_lines('2031-01-01','2031-12-31',NULL,'abc')->>'total_count')::int<>0 THEN RAISE EXCEPTION 'non-numeric supplier must match nothing'; END IF;
 r := public.get_procurement_invoice_lines('2031-01-01','2031-12-31',ARRAY['QA'],NULL,2);
 IF (r->>'total_count')::int<>6 OR NOT (r->>'truncated')::boolean OR jsonb_array_length(r->'lines')<>2 THEN RAISE EXCEPTION 'cap: %',r; END IF;
 r := public.get_procurement_invoice_lines('2031-01-01','2031-12-31','{}'::text[]);
 IF (r->>'total_count')::int<>6 THEN RAISE EXCEPTION 'empty terms = no filter: %',r; END IF;
 r := public.get_procurement_invoice_lines('2031-12-31','2031-01-01',ARRAY['QA']);
 IF (r->>'total_count')::int<>0 OR r->'lines'<>'[]'::jsonb THEN RAISE EXCEPTION 'invalid range: %',r; END IF;

 -- 6. service_role only
 IF has_function_privilege('anon','public.get_procurement_invoice_lines(date,date,text[],text,integer)','EXECUTE')
 OR has_function_privilege('authenticated','public.get_procurement_invoice_lines(date,date,text[],text,integer)','EXECUTE')
 OR NOT has_function_privilege('service_role','public.get_procurement_invoice_lines(date,date,text[],text,integer)','EXECUTE')
 OR has_function_privilege('anon','public.refresh_procurement_invoice_lines()','EXECUTE')
 OR has_function_privilege('authenticated','public.refresh_procurement_invoice_lines()','EXECUTE')
 OR has_table_privilege('anon','public.mart_procurement_invoice_lines_mat','SELECT')
 OR has_table_privilege('authenticated','public.mart_procurement_invoice_lines_mat','SELECT')
 OR NOT has_table_privilege('service_role','public.mart_procurement_invoice_lines_mat','SELECT') THEN RAISE EXCEPTION 'privileges'; END IF;
END $test$;
SELECT 'PASS: persisted lines = view, analysis parity, invoice-lines RPC contract and privileges' AS result;
ROLLBACK;
