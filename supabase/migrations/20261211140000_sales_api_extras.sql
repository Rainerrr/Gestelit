-- Sales API extras for the 9 Dec 2026 UI rebuild (spec §9 "extra asks"):
--  * create_sales_activity_resolving: save a report and mark the follow-up it answers as done, in one transaction.
--    Only the follow-up's logger may resolve it (the same rule as editing it).
--  * mart_sales_client_index: the customer master list with last contact, next callback, dormancy bucket,
--    "contacted this month" and 12-month invoices per currency, so the list can filter and sort in the database.
--    Money is masked in TypeScript for reps on customers they do not own; the view itself is service-role only.
--  * get_sales_owner_contact_counts: customers per owner by dormancy bucket and "not contacted this month".
-- Idempotent: CREATE OR REPLACE everywhere.
BEGIN;
SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.create_sales_activity_resolving(
  p_sales_user_id uuid,
  p_activity jsonb,
  p_resolves_activity_id uuid
) RETURNS public.sales_activity_logs
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  resolved_id uuid;
  r public.sales_activity_logs;
  created public.sales_activity_logs;
BEGIN
  IF p_sales_user_id IS NULL OR p_resolves_activity_id IS NULL OR p_activity IS NULL THEN
    RAISE EXCEPTION 'SALES_RESOLVES_ACTIVITY_INVALID';
  END IF;
  -- Lock and close the follow-up first; any failure below rolls this back too.
  UPDATE public.sales_activity_logs
     SET status = CASE WHEN status IN ('new', 'open', 'follow_up') THEN 'done' ELSE status END,
         last_edited_by_sales_user_id = p_sales_user_id
   WHERE id = p_resolves_activity_id
     AND sales_user_id = p_sales_user_id
  RETURNING id INTO resolved_id;
  IF resolved_id IS NULL THEN
    RAISE EXCEPTION 'SALES_RESOLVES_ACTIVITY_NOT_FOUND';
  END IF;

  r := jsonb_populate_record(NULL::public.sales_activity_logs, p_activity);
  INSERT INTO public.sales_activity_logs (
    event_type, event_at, salesperson, customer_name, customer_code, local_client_id, contact_person,
    contact_occurred, contact_reason, raw_note, ai_summary, ai_next_action, next_action_date,
    estimated_revenue, actual_revenue, currency, status, source,
    linked_bina_invoice_no, linked_bina_order_no, linked_bina_delivery_no, ai_confidence, metadata,
    sales_user_id, portal_submitted_at
  ) VALUES (
    r.event_type, COALESCE(r.event_at, now()), r.salesperson, r.customer_name, r.customer_code, r.local_client_id, r.contact_person,
    r.contact_occurred, r.contact_reason, r.raw_note, r.ai_summary, r.ai_next_action, r.next_action_date,
    r.estimated_revenue, r.actual_revenue, COALESCE(r.currency, 'ILS'), COALESCE(r.status, 'open'), COALESCE(r.source, 'manual'),
    r.linked_bina_invoice_no, r.linked_bina_order_no, r.linked_bina_delivery_no, r.ai_confidence, COALESCE(r.metadata, '{}'::jsonb),
    p_sales_user_id, r.portal_submitted_at
  )
  RETURNING * INTO created;
  RETURN created;
END;
$$;
REVOKE ALL ON FUNCTION public.create_sales_activity_resolving(uuid, jsonb, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_sales_activity_resolving(uuid, jsonb, uuid) TO service_role;
COMMENT ON FUNCTION public.create_sales_activity_resolving(uuid, jsonb, uuid) IS
  'Inserts a sales activity and marks the follow-up it resolves as done (only when that follow-up was logged by the same user) in one transaction.';

CREATE OR REPLACE VIEW public.mart_sales_client_index WITH (security_invoker = true) AS
WITH logs AS (
  SELECT
    COALESCE('bina:' || l.customer_code::text, 'local:' || l.local_client_id::text) AS client_key,
    l.id, l.event_type, l.event_at, l.created_at, l.status, l.next_action_date, l.ai_next_action,
    (l.contact_occurred IS TRUE
      OR (l.contact_occurred IS NULL AND l.event_type IN ('meeting', 'call', 'sale', 'follow_up'))) AS is_human
  FROM public.sales_activity_logs l
  WHERE l.customer_code IS NOT NULL OR l.local_client_id IS NOT NULL
),
activity AS (
  SELECT
    client_key,
    count(*)::bigint AS activity_count,
    max(event_at) AS last_activity_at,
    max(event_at) FILTER (WHERE is_human) AS last_contact_at,
    (array_agg(id ORDER BY event_at DESC, created_at DESC) FILTER (WHERE is_human))[1] AS last_contact_activity_id,
    (array_agg(event_type ORDER BY event_at DESC, created_at DESC) FILTER (WHERE is_human))[1] AS last_contact_type,
    min(next_action_date) FILTER (WHERE status IN ('new', 'open', 'follow_up') AND next_action_date IS NOT NULL) AS next_action_date,
    (array_agg(ai_next_action ORDER BY next_action_date ASC NULLS LAST, event_at DESC)
      FILTER (WHERE status IN ('new', 'open', 'follow_up') AND NULLIF(btrim(ai_next_action), '') IS NOT NULL))[1] AS next_action
  FROM logs
  GROUP BY client_key
),
invoice_currency AS (
  SELECT i.customer_code, i.currency, sum(i.total_amount) AS total_amount, count(*)::bigint AS invoice_count
  FROM public.bina_projection_customer_invoice_headers i
  WHERE i.customer_code IS NOT NULL AND i.invoice_at >= now() - interval '12 months'
  GROUP BY i.customer_code, i.currency
),
invoices AS (
  SELECT
    customer_code,
    jsonb_agg(jsonb_build_object('currency', currency, 'total_amount', total_amount, 'invoice_count', invoice_count)
      ORDER BY (currency = 'ILS') DESC, currency) AS invoiced_12m,
    -- Ordering key only (never shown): amounts are not converted between currencies.
    sum(COALESCE(total_amount, 0)) AS invoiced_12m_rank
  FROM invoice_currency
  GROUP BY customer_code
),
month AS (
  SELECT (date_trunc('month', now() AT TIME ZONE 'Asia/Jerusalem') AT TIME ZONE 'Asia/Jerusalem') AS month_start_at
)
SELECT
  d.client_ref,
  d.local_client_id,
  d.customer_code,
  d.customer_code_text,
  d.customer_name,
  d.customer_group,
  d.status,
  d.area,
  d.bookkeeping_no,
  d.tax_id,
  d.contact_person,
  d.phone,
  d.mobile,
  d.email,
  d.salesperson,
  d.opened_at,
  d.source_filename,
  d.source_updated_at,
  d.imported_at,
  d.source,
  d.sync_status,
  d.account_manager,
  d.account_manager_sales_user_id,
  COALESCE(a.activity_count, 0)::bigint AS activity_count,
  a.last_activity_at,
  a.last_contact_at,
  a.last_contact_activity_id,
  a.last_contact_type,
  CASE WHEN a.last_contact_at IS NULL THEN NULL
       ELSE GREATEST(0, (now()::date - a.last_contact_at::date))::integer END AS days_since_contact,
  CASE
    WHEN a.last_contact_at IS NULL THEN 'unknown'
    WHEN a.last_contact_at >= now() - interval '90 days' THEN 'active'
    WHEN a.last_contact_at >= now() - interval '180 days' THEN 'attention'
    ELSE 'dormant'
  END AS dormancy_bucket,
  COALESCE(a.last_contact_at >= m.month_start_at, false) AS contacted_this_month,
  a.next_action_date,
  a.next_action,
  COALESCE(inv.invoiced_12m, '[]'::jsonb) AS invoiced_12m,
  COALESCE(inv.invoiced_12m_rank, 0) AS invoiced_12m_rank
FROM public.sales_customer_directory d
CROSS JOIN month m
LEFT JOIN activity a
  ON a.client_key = CASE WHEN d.customer_code IS NOT NULL THEN 'bina:' || d.customer_code::text ELSE d.client_ref END
LEFT JOIN invoices inv ON inv.customer_code = d.customer_code;

COMMENT ON VIEW public.mart_sales_client_index IS
  'Customer list for the sales app: directory row + owner, last human contact (Gestelit only), next open callback, dormancy bucket (90/180 days), contacted this Israel month, 12-month BINA invoices per currency. Callers mask money for reps on customers they do not own.';
REVOKE ALL ON public.mart_sales_client_index FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.mart_sales_client_index TO service_role;

-- Hebrew-tolerant search keys (same computed fields as on sales_customer_directory).
CREATE OR REPLACE FUNCTION public.customer_name_search_key(r public.mart_sales_client_index) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.customer_name) $$;
REVOKE ALL ON FUNCTION public.customer_name_search_key(public.mart_sales_client_index) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.customer_name_search_key(public.mart_sales_client_index) TO service_role, authenticated;
CREATE OR REPLACE FUNCTION public.customer_group_search_key(r public.mart_sales_client_index) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.customer_group) $$;
REVOKE ALL ON FUNCTION public.customer_group_search_key(public.mart_sales_client_index) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.customer_group_search_key(public.mart_sales_client_index) TO service_role, authenticated;
CREATE OR REPLACE FUNCTION public.account_manager_search_key(r public.mart_sales_client_index) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.he_search_key(r.account_manager) $$;
REVOKE ALL ON FUNCTION public.account_manager_search_key(public.mart_sales_client_index) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.account_manager_search_key(public.mart_sales_client_index) TO service_role, authenticated;

-- Customers per owner: dormancy buckets and "not contacted this month". A manager (sales_team_view) gets every
-- owner; anyone else gets only their own row. No money.
CREATE OR REPLACE FUNCTION public.get_sales_owner_contact_counts(viewer_id uuid)
RETURNS TABLE (
  sales_user_id uuid,
  owner_name text,
  customers bigint,
  active bigint,
  attention bigint,
  dormant bigint,
  unknown bigint,
  not_contacted_this_month bigint
)
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = pg_catalog, public
SET statement_timeout = '10s'
AS $$
  SELECT
    c.account_manager_sales_user_id,
    COALESCE(max(u.full_name), max(c.account_manager)),
    count(*)::bigint,
    count(*) FILTER (WHERE c.dormancy_bucket = 'active')::bigint,
    count(*) FILTER (WHERE c.dormancy_bucket = 'attention')::bigint,
    count(*) FILTER (WHERE c.dormancy_bucket = 'dormant')::bigint,
    count(*) FILTER (WHERE c.dormancy_bucket = 'unknown')::bigint,
    count(*) FILTER (WHERE NOT c.contacted_this_month)::bigint
  FROM public.mart_sales_client_index c
  LEFT JOIN public.sales_users u ON u.id = c.account_manager_sales_user_id
  WHERE c.account_manager_sales_user_id IS NOT NULL
    AND (c.account_manager_sales_user_id = viewer_id OR public.sales_user_has_scope(viewer_id, 'sales_team_view'))
  GROUP BY c.account_manager_sales_user_id
$$;
REVOKE ALL ON FUNCTION public.get_sales_owner_contact_counts(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_sales_owner_contact_counts(uuid) TO service_role;
COMMENT ON FUNCTION public.get_sales_owner_contact_counts(uuid) IS
  'Per owner: customers, dormancy buckets and not-contacted-this-month counts from mart_sales_client_index. Managers see all owners, others only themselves.';

COMMIT;
NOTIFY pgrst, 'reload schema';
