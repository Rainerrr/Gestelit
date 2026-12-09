-- B6 (meeting 9 Dec 2026): persist procurement invoice lines.
-- public.mart_procurement_invoice_lines is a plain view over the BINA JSONB tables (with the
-- duplicate-header exclusion), so every procurement search re-joined every supplier-invoice line.
-- This materialized view stores exactly that view's rows plus two stored search columns:
--   search_plain = lower(item_code||' '||item_name||' '||supplier_name), the plain-match haystack;
--   search_key   = he_search_key(item_code||'|'||item_name||'|'||supplier_name), the Hebrew-tolerant
--                  haystack. The '|' separators keep he_key_contains() semantics (he_search_key drops
--                  spaces, so ' ' would let a key match across two fields).
-- Refreshed by public.refresh_procurement_invoice_lines(), which app/api/bina/sync/route.ts calls after
-- each sync request that changed HeshSapakRashi or HeshSapakNigrar rows. REFRESH ... CONCURRENTLY keeps
-- readers on the previous rows until the new ones commit.
BEGIN; SET LOCAL lock_timeout='3s';

CREATE MATERIALIZED VIEW IF NOT EXISTS public.mart_procurement_invoice_lines_mat AS
SELECT v.bina_id,v.item_code,v.item_name,v.unit,v.quantity,v.unit_price,v.line_amount,v.currency,
 v.supplier_code,v.supplier_name,v.invoice_no,v.work_year,v.invoice_at,v.quarter,v.synced_at,
 lower(COALESCE(v.item_code,'')||' '||COALESCE(v.item_name,'')||' '||COALESCE(v.supplier_name,'')) AS search_plain,
 public.he_search_key(COALESCE(v.item_code,'')||'|'||COALESCE(v.item_name,'')||'|'||COALESCE(v.supplier_name,'')) AS search_key
FROM public.mart_procurement_invoice_lines v
WITH DATA;

-- bina_id is the invoice line's primary key and the view joins each line to at most one header
-- (duplicate headers are excluded), so it is unique; REFRESH CONCURRENTLY needs this index.
CREATE UNIQUE INDEX IF NOT EXISTS mart_procurement_invoice_lines_mat_bina_id ON public.mart_procurement_invoice_lines_mat (bina_id);
CREATE INDEX IF NOT EXISTS mart_procurement_invoice_lines_mat_invoice_at ON public.mart_procurement_invoice_lines_mat (invoice_at DESC);
CREATE INDEX IF NOT EXISTS mart_procurement_invoice_lines_mat_supplier ON public.mart_procurement_invoice_lines_mat (supplier_code, invoice_at DESC);

-- Trigram indexes for the substring searches (LIKE '%term%'), only where pg_trgm is installed
-- (20260719120000 installs it in schema extensions; the opclass is looked up wherever it lives).
DO $trgm$
DECLARE ext_schema text;
BEGIN
  SELECT n.nspname INTO ext_schema FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace WHERE e.extname='pg_trgm';
  IF ext_schema IS NULL THEN
    RAISE NOTICE 'pg_trgm not installed: procurement search runs without trigram indexes';
    RETURN;
  END IF;
  EXECUTE format('CREATE INDEX IF NOT EXISTS mart_procurement_invoice_lines_mat_search_key ON public.mart_procurement_invoice_lines_mat USING gin (search_key %I.gin_trgm_ops)', ext_schema);
  EXECUTE format('CREATE INDEX IF NOT EXISTS mart_procurement_invoice_lines_mat_search_plain ON public.mart_procurement_invoice_lines_mat USING gin (search_plain %I.gin_trgm_ops)', ext_schema);
END $trgm$;

-- LIKE pattern for "contains this exact text": strpos(h,n)>0 is the same as h LIKE '%'||escaped(n)||'%'
-- (backslash is LIKE's default escape), and the LIKE form can use the trigram indexes.
CREATE OR REPLACE FUNCTION public.procurement_contains_pattern(needle text)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path TO 'public','pg_catalog' AS $$
  SELECT '%'||replace(replace(replace(COALESCE(needle,''),'\','\\'),'%','\%'),'_','\_')||'%'
$$;

CREATE OR REPLACE FUNCTION public.refresh_procurement_invoice_lines()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','pg_catalog' SET statement_timeout TO '120s' AS $$
DECLARE started timestamptz := clock_timestamp(); total bigint;
BEGIN
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.mart_procurement_invoice_lines_mat;
  SELECT count(*) INTO total FROM public.mart_procurement_invoice_lines_mat;
  RETURN jsonb_build_object('rows',total,'refreshedAt',clock_timestamp(),
    'durationMs',round(extract(epoch FROM clock_timestamp()-started)*1000));
END $$;

REVOKE ALL ON public.mart_procurement_invoice_lines_mat FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.mart_procurement_invoice_lines_mat TO service_role;
REVOKE ALL ON FUNCTION public.procurement_contains_pattern(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.procurement_contains_pattern(text) TO service_role;
REVOKE ALL ON FUNCTION public.refresh_procurement_invoice_lines() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_procurement_invoice_lines() TO service_role;
COMMIT;
NOTIFY pgrst,'reload schema';
