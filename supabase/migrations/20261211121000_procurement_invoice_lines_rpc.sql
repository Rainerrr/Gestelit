-- B3 + B6 (meeting 9 Dec 2026).
-- 1. get_procurement_analysis reads the persisted lines (mart_procurement_invoice_lines_mat) instead of
--    the JSONB view. Same signature, same output; matching rewritten to the stored search columns:
--      strpos(lower(code||' '||name||' '||supplier), lower(term))>0  ==  search_plain LIKE contains(lower(term))
--      he_key_contains(code||'|'||name||'|'||supplier, term)         ==  length(key(term))>=3 AND search_key LIKE contains(key(term))
-- 2. New get_procurement_invoice_lines: the matched invoice LINES (detail table, Excel sheet, AI export).
--    Contract shared with the AI export tool: do not rename or reshape.
BEGIN; SET LOCAL lock_timeout='3s';

CREATE OR REPLACE FUNCTION public.get_procurement_analysis(date_from date, date_to date, search_text text DEFAULT ''::text, filter_supplier_code integer DEFAULT NULL::integer, filter_supplier_role text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
 SET statement_timeout TO '15s'
AS $function$
WITH search AS MATERIALIZED (
 -- Patterns computed once (not per line). key_pattern is NULL unless the Hebrew-tolerant fallback
 -- applies: key of 3+ characters and no line in the range [and supplier] matches the plain search.
 SELECT COALESCE(search_text,'')='' AS no_search,
  public.procurement_contains_pattern(lower(search_text)) AS plain_pattern,
  CASE WHEN length(public.he_search_key(search_text))>=3
        AND NOT EXISTS (SELECT 1 FROM public.mart_procurement_invoice_lines_mat x
          WHERE x.invoice_at>=date_from AND x.invoice_at<date_to+1
          AND (filter_supplier_code IS NULL OR x.supplier_code=filter_supplier_code)
          AND x.search_plain LIKE public.procurement_contains_pattern(lower(search_text)))
       THEN public.procurement_contains_pattern(public.he_search_key(search_text)) END AS key_pattern
), matched AS MATERIALIZED (
 SELECT l.*,r.role AS supplier_role,r.origin_region
 FROM public.mart_procurement_invoice_lines_mat l
 CROSS JOIN search s
 LEFT JOIN public.supplier_roles r ON r.supplier_code=l.supplier_code
 WHERE l.invoice_at>=date_from AND l.invoice_at<date_to+1
 AND date_from<=date_to AND date_to-date_from<=3660
 AND (s.no_search OR l.search_plain LIKE s.plain_pattern OR l.search_key LIKE s.key_pattern)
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

-- Matched supplier-invoice lines, newest first.
--   search_terms: OR of terms; each term matches like get_procurement_analysis's search_text (plain
--     substring first; the Hebrew-tolerant key only when no line in the range [and supplier] matches that
--     term plainly). NULL, empty array or only blank terms = no search filter.
--   supplier_code: exact BINA supplier code as text (a non-numeric code matches nothing).
--   row_limit: lines returned, 1..5000 (default 2000); total_count counts every match, truncated says
--     whether lines were cut.
-- Same annotation exclusion as get_procurement_analysis (blank/underscore code AND zero/missing quantity,
-- price and amount); the duplicate-header exclusion is in the persisted lines. An invalid range
-- (from > to, or more than 3660 days) returns no lines, as get_procurement_analysis does.
CREATE OR REPLACE FUNCTION public.get_procurement_invoice_lines(date_from date, date_to date, search_terms text[] DEFAULT NULL, supplier_code text DEFAULT NULL, row_limit int DEFAULT 2000)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
 SET statement_timeout TO '15s'
AS $function$
WITH params AS MATERIALIZED (
 SELECT CASE WHEN btrim(get_procurement_invoice_lines.supplier_code) ~ '^[0-9]{1,9}$'
             THEN btrim(get_procurement_invoice_lines.supplier_code)::integer END AS supplier_int,
        NULLIF(btrim(COALESCE(get_procurement_invoice_lines.supplier_code,'')),'') IS NOT NULL AS supplier_filtered,
        LEAST(GREATEST(COALESCE(get_procurement_invoice_lines.row_limit,2000),1),5000) AS cap,
        (get_procurement_invoice_lines.date_from<=get_procurement_invoice_lines.date_to
         AND get_procurement_invoice_lines.date_to-get_procurement_invoice_lines.date_from<=3660) AS valid_range
), terms AS MATERIALIZED (
 SELECT public.procurement_contains_pattern(lower(t.term)) AS plain_pattern,
  CASE WHEN length(public.he_search_key(t.term))>=3
        AND NOT EXISTS (SELECT 1 FROM public.mart_procurement_invoice_lines_mat x, params p
          WHERE x.invoice_at>=get_procurement_invoice_lines.date_from AND x.invoice_at<get_procurement_invoice_lines.date_to+1
          AND (NOT p.supplier_filtered OR x.supplier_code=p.supplier_int)
          AND x.search_plain LIKE public.procurement_contains_pattern(lower(t.term)))
       THEN public.procurement_contains_pattern(public.he_search_key(t.term)) END AS key_pattern
 FROM (SELECT DISTINCT term FROM unnest(get_procurement_invoice_lines.search_terms) AS term WHERE COALESCE(term,'')<>'') t
), matched AS MATERIALIZED (
 SELECT l.bina_id,l.invoice_at,l.invoice_no,l.supplier_code,l.supplier_name,l.item_code,l.item_name,
  l.unit,l.quantity,l.unit_price,l.line_amount,l.currency
 FROM public.mart_procurement_invoice_lines_mat l, params p
 WHERE p.valid_range
 AND l.invoice_at>=get_procurement_invoice_lines.date_from AND l.invoice_at<get_procurement_invoice_lines.date_to+1
 AND (NOT p.supplier_filtered OR l.supplier_code=p.supplier_int)
 AND (NOT EXISTS (SELECT 1 FROM terms)
      OR EXISTS (SELECT 1 FROM terms t WHERE l.search_plain LIKE t.plain_pattern OR l.search_key LIKE t.key_pattern))
 AND (NULLIF(NULLIF(btrim(l.item_code),''),'_') IS NOT NULL
      OR COALESCE(l.quantity,0)<>0 OR COALESCE(l.unit_price,0)<>0 OR COALESCE(l.line_amount,0)<>0)
), page AS (
 SELECT * FROM matched ORDER BY invoice_at DESC,invoice_no DESC NULLS LAST,bina_id LIMIT (SELECT cap FROM params)
)
SELECT jsonb_build_object(
 'lines',COALESCE((SELECT jsonb_agg(jsonb_build_object(
   'invoice_at',invoice_at,'invoice_no',invoice_no,'supplier_code',supplier_code,'supplier_name',supplier_name,
   'item_code',item_code,'item_name',item_name,'unit',unit,'quantity',quantity,'unit_price',unit_price,
   'line_amount',line_amount,'currency',currency) ORDER BY invoice_at DESC,invoice_no DESC NULLS LAST,bina_id) FROM page),'[]'::jsonb),
 'total_count',(SELECT count(*) FROM matched)::integer,
 'truncated',(SELECT count(*) FROM matched)>(SELECT cap FROM params));
$function$;

REVOKE ALL ON FUNCTION public.get_procurement_analysis(date,date,text,integer,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.get_procurement_analysis(date,date,text,integer,text) TO service_role;
REVOKE ALL ON FUNCTION public.get_procurement_invoice_lines(date,date,text[],text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.get_procurement_invoice_lines(date,date,text[],text,integer) TO service_role;
COMMIT;
NOTIFY pgrst,'reload schema';
