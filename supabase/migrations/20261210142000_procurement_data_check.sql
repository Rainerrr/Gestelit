-- Plan 3.1 (R3) + 1.6 part 1: deterministic procurement data check.
-- Per grain it reports row count, business-date range, % missing
-- unit / quantity / supplier / date / currency, latest sync and whether the
-- source is only a recent-window sample (bina_source_contracts).
-- Receipt lines (TovinNigrar) and supplier rows (TMSapakNigrar) are synced but
-- their item, quantity, unit and header-link columns are NOT identified in the
-- repo (scripts/bina-sync.txt pulls SELECT *, BINA_TABLE_MAP lists the link as
-- open). They are counted only, and every field is reported as not_mapped
-- instead of guessing JSON keys. Purchase orders are not synced at all.
BEGIN; SET LOCAL lock_timeout='3s';
CREATE OR REPLACE FUNCTION public.procurement_check_measure(missing bigint,total bigint)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=public,pg_catalog AS $$
 SELECT jsonb_build_object('status','measured','missing',COALESCE(missing,0),'total',COALESCE(total,0),
  'pct',CASE WHEN COALESCE(total,0)=0 THEN NULL ELSE round(100.0*COALESCE(missing,0)/total,1) END);
$$;
REVOKE ALL ON FUNCTION public.procurement_check_measure(bigint,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.procurement_check_measure(bigint,bigint) TO service_role;

CREATE OR REPLACE FUNCTION public.get_procurement_data_check(date_from date,date_to date,search_text text DEFAULT '')
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public,pg_catalog SET statement_timeout='15s' AS $$
WITH params AS (
 SELECT date_from AS f,date_to AS t,lower(COALESCE(search_text,'')) AS s,
 (date_from IS NOT NULL AND date_to IS NOT NULL AND date_from<=date_to AND date_to-date_from<=3660) AS ok
), contracts AS (
 SELECT source_table,supports_full_snapshot,known_gap FROM public.bina_source_contracts
), inv_all AS MATERIALIZED (
 SELECT l.* FROM public.mart_procurement_invoice_lines l,params p
 WHERE p.ok AND (l.invoice_at IS NULL OR (l.invoice_at>=p.f AND l.invoice_at<p.t+1))
 AND (p.s='' OR strpos(lower(COALESCE(l.item_code,'')||' '||COALESCE(l.item_name,'')||' '||COALESCE(l.supplier_name,'')),p.s)>0)
 AND (NULLIF(NULLIF(btrim(l.item_code),''),'_') IS NOT NULL
   OR COALESCE(l.quantity,0)<>0 OR COALESCE(l.unit_price,0)<>0 OR COALESCE(l.line_amount,0)<>0)
), inv AS (
 SELECT
  count(*) FILTER(WHERE i.invoice_at>=p.f AND i.invoice_at<p.t+1) n,
  count(*) FILTER(WHERE i.invoice_at IS NULL) undated,
  count(*) FILTER(WHERE i.invoice_at>=p.f AND i.invoice_at<p.t+1 AND i.unit IS NULL) no_unit,
  count(*) FILTER(WHERE i.invoice_at>=p.f AND i.invoice_at<p.t+1 AND i.quantity IS NULL) no_qty,
  count(*) FILTER(WHERE i.invoice_at>=p.f AND i.invoice_at<p.t+1 AND i.supplier_code IS NULL) no_supplier,
  count(*) FILTER(WHERE i.invoice_at>=p.f AND i.invoice_at<p.t+1 AND i.currency='UNKNOWN') no_currency,
  min(i.invoice_at) FILTER(WHERE i.invoice_at>=p.f AND i.invoice_at<p.t+1)::date first_date,
  max(i.invoice_at) FILTER(WHERE i.invoice_at>=p.f AND i.invoice_at<p.t+1)::date last_date
 FROM inv_all i CROSS JOIN params p
), req AS (
 SELECT count(*) n,
  count(*) FILTER(WHERE r.quantity IS NULL) no_qty,
  count(*) FILTER(WHERE r.supplier_code IS NULL) no_supplier,
  count(*) FILTER(WHERE NULLIF(NULLIF(btrim(r.currency),''),'0') IS NULL) no_currency
 FROM public.stg_bina_purchase_request_lines r,params p
 WHERE p.ok AND (p.s='' OR strpos(lower(COALESCE(r.item_code,'')||' '||COALESCE(r.item_name,'')||' '||COALESCE(r.supplier_name,'')),p.s)>0)
), rcpt_all AS MATERIALIZED (
 SELECT g.* FROM public.stg_bina_goods_receipts g,params p
 WHERE p.ok AND (g.receipt_at IS NULL OR (g.receipt_at>=p.f AND g.receipt_at<p.t+1))
 AND (p.s='' OR strpos(lower(COALESCE(g.supplier_name,'')),p.s)>0)
), rcpt AS (
 SELECT
  count(*) FILTER(WHERE g.receipt_at>=p.f AND g.receipt_at<p.t+1) n,
  count(*) FILTER(WHERE g.receipt_at IS NULL) undated,
  count(*) FILTER(WHERE g.receipt_at>=p.f AND g.receipt_at<p.t+1 AND g.supplier_code IS NULL) no_supplier,
  min(g.receipt_at) FILTER(WHERE g.receipt_at>=p.f AND g.receipt_at<p.t+1)::date first_date,
  max(g.receipt_at) FILTER(WHERE g.receipt_at>=p.f AND g.receipt_at<p.t+1)::date last_date
 FROM rcpt_all g CROSS JOIN params p
), sync AS (
 SELECT
  (SELECT max(synced_at) FROM public.bina_heshsapaknigrar) inv_sync,
  (SELECT max(synced_at) FROM public.bina_bakashanigrar) req_sync,
  (SELECT max(synced_at) FROM public.bina_tovinrashi) rcpt_sync,
  (SELECT max(synced_at) FROM public.bina_tovinnigrar) rline_sync,
  (SELECT count(*) FROM public.bina_tovinnigrar) rline_rows,
  (SELECT max(synced_at) FROM public.bina_tmsapaknigrar) tm_sync,
  (SELECT count(*) FROM public.bina_tmsapaknigrar) tm_rows
), not_mapped AS (SELECT jsonb_build_object('status','not_mapped') v),
not_on_grain AS (SELECT jsonb_build_object('status','not_on_grain') v)
SELECT jsonb_build_object(
 'from',p.f,'to',p.t,'search',p.s,'valid',p.ok,'generatedAt',now(),
 'rules',jsonb_build_object(
  'grains','Grains are never summed together. A receipt is not a purchase order; a purchase request is not a purchase order.',
  'pct','pct = missing / total within this grain and filter; null when total is 0',
  'not_mapped','the column exists in BINA but its name is not identified in this system yet; nothing is guessed',
  'not_on_grain','this grain does not carry the field (for example receipt headers carry no item or quantity)',
  'undatedRows','rows with no business date; they cannot fall inside any date range and are reported separately'),
 'grains',jsonb_build_array(
  jsonb_build_object('grain','supplier_invoice_line','grainLabel','חשבונית ספק','sourceTables',jsonb_build_array('HeshSapakRashi','HeshSapakNigrar'),
   'status','synced','rows',inv.n,'undatedRows',inv.undated,'dateFilterApplied',true,'searchApplied','item_code_name_supplier',
   'firstDate',inv.first_date,'lastDate',inv.last_date,'latestSync',sync.inv_sync,
   'recentWindowSample',NOT COALESCE((SELECT supports_full_snapshot FROM contracts WHERE source_table='HeshSapakNigrar'),false),
   'knownGap',(SELECT known_gap FROM contracts WHERE source_table='HeshSapakNigrar'),
   'missing',jsonb_build_object('unit',procurement_check_measure(inv.no_unit,inv.n),'quantity',procurement_check_measure(inv.no_qty,inv.n),
    'supplier',procurement_check_measure(inv.no_supplier,inv.n),'date',procurement_check_measure(inv.undated,inv.n+inv.undated),
    'currency',procurement_check_measure(inv.no_currency,inv.n))),
  jsonb_build_object('grain','purchase_request_line','grainLabel','בקשת רכש','sourceTables',jsonb_build_array('BakashaNigrar'),
   'status','synced','rows',req.n,'undatedRows',req.n,'dateFilterApplied',false,'searchApplied','item_code_name_supplier',
   'firstDate',NULL,'lastDate',NULL,'latestSync',sync.req_sync,
   'recentWindowSample',NOT COALESCE((SELECT supports_full_snapshot FROM contracts WHERE source_table='BakashaNigrar'),false),
   'knownGap','request lines carry no business date in this system; the request header with its date is not synced',
   'missing',jsonb_build_object('unit',(SELECT v FROM not_mapped),'quantity',procurement_check_measure(req.no_qty,req.n),
    'supplier',procurement_check_measure(req.no_supplier,req.n),'date',procurement_check_measure(req.n,req.n),
    'currency',procurement_check_measure(req.no_currency,req.n))),
  jsonb_build_object('grain','goods_receipt_header','grainLabel','תעודת קליטה','sourceTables',jsonb_build_array('TovinRashi'),
   'status','synced','rows',rcpt.n,'undatedRows',rcpt.undated,'dateFilterApplied',true,'searchApplied','supplier_name_only',
   'firstDate',rcpt.first_date,'lastDate',rcpt.last_date,'latestSync',sync.rcpt_sync,
   'recentWindowSample',NOT COALESCE((SELECT supports_full_snapshot FROM contracts WHERE source_table='TovinRashi'),false),
   'knownGap','receipt headers carry no item or quantity; their status text is not an order type',
   'missing',jsonb_build_object('unit',(SELECT v FROM not_on_grain),'quantity',(SELECT v FROM not_on_grain),
    'supplier',procurement_check_measure(rcpt.no_supplier,rcpt.n),'date',procurement_check_measure(rcpt.undated,rcpt.n+rcpt.undated),
    'currency',(SELECT v FROM not_on_grain))),
  jsonb_build_object('grain','goods_receipt_line','grainLabel','תעודת קליטה (שורות)','sourceTables',jsonb_build_array('TovinNigrar'),
   'status','synced_unmapped','rows',sync.rline_rows,'undatedRows',NULL,'dateFilterApplied',false,'searchApplied','not_applicable',
   'firstDate',NULL,'lastDate',NULL,'latestSync',sync.rline_sync,
   'recentWindowSample',NOT COALESCE((SELECT supports_full_snapshot FROM contracts WHERE source_table='TovinNigrar'),false),
   'knownGap','item, quantity, unit and receipt-header link columns not identified yet (needs BINA discovery); rows are counted only',
   'missing',jsonb_build_object('unit',(SELECT v FROM not_mapped),'quantity',(SELECT v FROM not_mapped),
    'supplier',(SELECT v FROM not_mapped),'date',(SELECT v FROM not_mapped),'currency',(SELECT v FROM not_mapped))),
  jsonb_build_object('grain','supplier_commitment_line','grainLabel','שורות ספק (משמעות טרם אומתה)','sourceTables',jsonb_build_array('TMSapakNigrar'),
   'status','synced_unmapped','rows',sync.tm_rows,'undatedRows',NULL,'dateFilterApplied',false,'searchApplied','not_applicable',
   'firstDate',NULL,'lastDate',NULL,'latestSync',sync.tm_sync,
   'recentWindowSample',NOT COALESCE((SELECT supports_full_snapshot FROM contracts WHERE source_table='TMSapakNigrar'),false),
   'knownGap','meaning and columns not confirmed (needs BINA discovery); rows are counted only',
   'missing',jsonb_build_object('unit',(SELECT v FROM not_mapped),'quantity',(SELECT v FROM not_mapped),
    'supplier',(SELECT v FROM not_mapped),'date',(SELECT v FROM not_mapped),'currency',(SELECT v FROM not_mapped))),
  jsonb_build_object('grain','purchase_order_line','grainLabel','הזמנת רכש','sourceTables','[]'::jsonb,
   'status','not_synced','rows',NULL,'undatedRows',NULL,'dateFilterApplied',false,'searchApplied','not_applicable',
   'firstDate',NULL,'lastDate',NULL,'latestSync',NULL,'recentWindowSample',NULL,
   'knownGap','purchase-order tables are not synced from BINA yet',
   'missing',jsonb_build_object('unit',(SELECT v FROM not_mapped),'quantity',(SELECT v FROM not_mapped),
    'supplier',(SELECT v FROM not_mapped),'date',(SELECT v FROM not_mapped),'currency',(SELECT v FROM not_mapped)))
 ))
FROM params p,inv,req,rcpt,sync;
$$;
REVOKE ALL ON FUNCTION public.get_procurement_data_check(date,date,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.get_procurement_data_check(date,date,text) TO service_role;
COMMIT; NOTIFY pgrst,'reload schema';
