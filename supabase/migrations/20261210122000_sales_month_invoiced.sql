-- "כמה מכרתי החודש" (plan 1.5, S5): invoiced amount per currency for one month.
-- Basis = BINA customer invoices by invoice date (Israel time). Never mixes currencies.
-- Scoped like ai_query_sales_business: personal = assigned customers, team needs sales_team_view.
BEGIN;
SET LOCAL lock_timeout = '3s';
CREATE OR REPLACE FUNCTION public.get_sales_month_invoiced(viewer_id uuid, month_start date, requested_scope text DEFAULT 'personal')
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = pg_catalog, public
SET statement_timeout = '5s'
AS $$
DECLARE
  first_day date := date_trunc('month', month_start)::date;
  from_ts timestamptz := (date_trunc('month', month_start)::timestamp AT TIME ZONE 'Asia/Jerusalem');
  to_ts timestamptz := ((date_trunc('month', month_start) + interval '1 month')::timestamp AT TIME ZONE 'Asia/Jerusalem');
  team boolean;
  result jsonb;
BEGIN
  IF month_start IS NULL THEN RAISE EXCEPTION 'SALES_KPI_MONTH_REQUIRED'; END IF;
  IF requested_scope = 'team' THEN
    IF NOT public.sales_user_has_scope(viewer_id, 'sales_team_view') THEN RAISE EXCEPTION 'SALES_KPI_SCOPE_FORBIDDEN'; END IF;
    team := true;
  ELSIF requested_scope = 'personal' AND public.sales_user_has_scope(viewer_id, 'sales_personal_view') THEN
    team := false;
  ELSE RAISE EXCEPTION 'SALES_KPI_SCOPE_FORBIDDEN'; END IF;

  SELECT jsonb_build_object(
    'month', to_char(first_day, 'YYYY-MM'),
    'basis', 'invoice_date',
    'scope', CASE WHEN team THEN 'team' ELSE 'personal' END,
    'rows', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('currency', currency, 'total_amount', total_amount, 'invoice_count', invoice_count) ORDER BY currency)
      FROM (
        SELECT i.currency, sum(i.total_amount) AS total_amount, count(*) AS invoice_count
        FROM public.mart_sales_bina_invoices i
        WHERE i.invoice_at >= from_ts AND i.invoice_at < to_ts
          AND (team OR i.account_manager_sales_user_id = viewer_id)
        GROUP BY i.currency
      ) g), '[]'::jsonb),
    'missing_amount_count', (
      SELECT count(*) FROM public.mart_sales_bina_invoices i
      WHERE i.invoice_at >= from_ts AND i.invoice_at < to_ts AND i.total_amount IS NULL
        AND (team OR i.account_manager_sales_user_id = viewer_id)),
    'coverage_from', (SELECT min(invoice_at) FROM public.bina_projection_customer_invoice_headers),
    'latest_sync', (SELECT max(synced_at) FROM public.bina_projection_customer_invoice_headers)
  ) INTO result;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.get_sales_month_invoiced(uuid, date, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_sales_month_invoiced(uuid, date, text) TO service_role;
COMMENT ON FUNCTION public.get_sales_month_invoiced(uuid, date, text) IS
  'Monthly invoiced KPI per currency. Basis: BINA customer invoice date (Asia/Jerusalem). Personal scope = invoices of customers assigned to the viewer. Not profit and not order value.';
COMMIT;
NOTIFY pgrst, 'reload schema';
