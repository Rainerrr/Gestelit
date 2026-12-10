-- Plan 0.5 (R1, G7) + 3.2 D: replaces the LIVE get_procurement_analysis from
-- 20261124031000_procurement_placeholder_lines.sql (same annotation rule).
-- * per-item and per-group invoice_count = count(DISTINCT (invoice_no, work_year, supplier_code));
--   line_count keeps counting invoice LINES, never invoices.
-- * items / itemSuppliers aggregates over the whole range, so an item comparison
--   lists every supplier, including suppliers the question did not name.
-- * optional supplier filter and supplier-role filter (supplier_roles table).
-- The old 3-argument signature is dropped so PostgREST never sees two overloads;
-- callers that pass only date_from/date_to/search_text still resolve here.
BEGIN; SET LOCAL lock_timeout='3s';
DROP FUNCTION IF EXISTS public.get_procurement_analysis(date,date,text);
CREATE OR REPLACE FUNCTION public.get_procurement_analysis(
 date_from date,date_to date,search_text text DEFAULT '',
 filter_supplier_code integer DEFAULT NULL,filter_supplier_role text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public,pg_catalog SET statement_timeout='15s' AS $$
WITH matched AS MATERIALIZED (
 SELECT l.*,r.role AS supplier_role,r.origin_region
 FROM public.mart_procurement_invoice_lines l
 LEFT JOIN public.supplier_roles r ON r.supplier_code=l.supplier_code
 WHERE l.invoice_at>=date_from AND l.invoice_at<date_to+1
 AND date_from<=date_to AND date_to-date_from<=3660
 AND (COALESCE(search_text,'')='' OR strpos(lower(COALESCE(l.item_code,'')||' '||COALESCE(l.item_name,'')||' '||COALESCE(l.supplier_name,'')),lower(search_text))>0)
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
 'filters',jsonb_build_object('search',COALESCE(search_text,''),'supplierCode',filter_supplier_code,'supplierRole',filter_supplier_role),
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
$$;
REVOKE ALL ON FUNCTION public.get_procurement_analysis(date,date,text,integer,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.get_procurement_analysis(date,date,text,integer,text) TO service_role;
COMMIT; NOTIFY pgrst,'reload schema';
