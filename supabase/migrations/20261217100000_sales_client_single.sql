-- Opening one client (perf, Dec 2026): single-client reads never compute every client.
--
-- Production, 14-15 Dec: GET /api/sales/clients/[clientRef] p50 1.8 s / max 7.9 s; the client's history list
-- (GET /api/sales/activities?...&clientRef=) up to 5.9 s. Timed on production for one client:
-- mart_sales_client_profile WHERE client_ref = ... 854 ms (sales_client_profile_rows() builds every client, then the
-- filter applies), and a count over mart_sales_activity_scoped for one customer did not finish in 60 s (that view
-- joins the whole profile for every activity row it returns).
--
-- New read-only functions (names start with get_, so the app's write invalidation treats them as reads):
--  1. get_sales_client_profile(client_ref): the row of mart_sales_client_profile for one client (0 or 1 rows).
--     Same text as sales_client_profile_rows(), plus one filter: only the activities and invoices that can resolve
--     to this client are read (its code, the local ids and names of its directory rows, the code / local id / name in
--     the key). Each is then resolved and rolled up with exactly the same expressions; the directory and the
--     unique-name table stay complete, so the resolution is the same.
--  2. get_sales_client_activities(client_ref): the rows of mart_sales_activity_scoped for one client (same row
--     type), with the profile from (1) instead of every client's. PostgREST filters, orders, pages and counts it
--     like the view (GET /rpc/get_sales_client_activities?...).
--  3. get_sales_touch_labels(ids): the rows of mart_sales_touch_sequence for the given activities (same row type).
--     The view numbers every activity of every client (a window over the whole table) on each page of every feed;
--     this reads only the (client, event type) partitions of the given activities.
--  4. Indexes for the client page's invoice and delivery lists (customer_code, newest first) and the code-less
--     invoice name match.
-- Equality: for every client (2.8k) and every activity (21.2k) of a production-shaped copy, the functions return
-- exactly the views' rows (EXCEPT ALL both ways: 0 / 0); cache-check.sql parts 12-14 repeat it on production.
-- No view, table or existing function changes. Idempotent.
BEGIN; SET LOCAL lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS idx_bina_projection_customer_invoice_headers_customer
  ON public.bina_projection_customer_invoice_headers (customer_code, invoice_at DESC);
CREATE INDEX IF NOT EXISTS idx_bina_projection_customer_invoice_headers_codeless_name
  ON public.bina_projection_customer_invoice_headers (lower(trim(customer_name))) WHERE customer_code IS NULL;
CREATE INDEX IF NOT EXISTS idx_bina_projection_deliveries_customer
  ON public.bina_projection_deliveries (customer_code, delivery_at DESC);

CREATE OR REPLACE FUNCTION public.get_sales_client_profile(p_client_ref text)
 RETURNS TABLE(client_ref text, local_client_id uuid, customer_code integer, customer_name text, customer_group text, customer_status text, area text, bookkeeping_no text, tax_id text, contact_person text, phone text, mobile text, email text, opened_at date, directory_source text, account_manager_sales_user_id uuid, account_manager text, ownership_source text, ownership_confidence text, last_activity_id uuid, last_activity_at timestamp with time zone, last_activity_sales_user_id uuid, last_activity_salesperson text, last_activity_type text, last_activity_status text, next_action_date date, activity_count bigint, last_human_contact_at timestamp with time zone, contact_state text, dormancy_bucket text, days_since_last_human_contact integer, current_invoice_row_count bigint, last_invoice_at timestamp with time zone, last_commercial_activity_at timestamp with time zone, contact_coverage_scope text, is_complete_contact_history boolean, contact_confidence text, coverage_note text, data_freshness_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER ROWS 1
 SET search_path TO 'public', 'pg_catalog'
 SET work_mem TO '32MB'
AS $function$
WITH directory_rows AS (
  SELECT
    COALESCE(
      CASE WHEN d.customer_code IS NOT NULL THEN 'bina:' || d.customer_code::text END,
      CASE WHEN d.local_client_id IS NOT NULL THEN 'local:' || d.local_client_id::text END,
      d.client_ref) AS canonical_client_ref,
    d.local_client_id, d.customer_code, d.customer_name, d.customer_group, d.status, d.area, d.bookkeeping_no,
    d.tax_id, d.contact_person, d.phone, d.mobile, d.email, d.salesperson, d.opened_at, d.source, d.updated_at,
    lower(trim(d.customer_name)) AS normalized_name,
    CASE WHEN d.source = 'bina_index' THEN 0 ELSE 1 END AS source_priority
  FROM public.mart_sales_client_directory d
),
directory AS (
  SELECT DISTINCT ON (canonical_client_ref)
    canonical_client_ref AS client_ref, local_client_id, customer_code, customer_name, customer_group,
    status AS customer_status, area, bookkeeping_no, tax_id, contact_person, phone, mobile, email,
    salesperson AS directory_salesperson, opened_at, source AS directory_source, updated_at AS directory_updated_at,
    normalized_name
  FROM directory_rows
  ORDER BY canonical_client_ref, source_priority, updated_at DESC NULLS LAST
),
-- Directory names held by exactly one client (the name match and the invoice name match).
unique_names AS (
  SELECT normalized_name, min(client_ref) AS client_ref
  FROM directory
  GROUP BY normalized_name
  HAVING count(*) = 1
),
-- The client's identity: the local ids and names of its directory rows (all of them, before de-duplication) and
-- the code, local id or name in the key itself. Every activity or invoice that can resolve to this client matches
-- one of these (by_code: the code; by_local: a local id of its directory rows; by_name: a name of its directory
-- rows; the fallbacks: the key), so only those rows are read; each is then resolved with exactly the expressions of
-- sales_client_profile_rows().
keys AS (
  SELECT
    CASE WHEN p_client_ref ~ '^bina:-?[0-9]{1,18}$' THEN substr(p_client_ref, 6)::bigint END AS code,
    CASE WHEN p_client_ref ~* '^local:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN substr(p_client_ref, 7)::uuid END AS local_id,
    COALESCE((SELECT array_agg(DISTINCT r.local_client_id) FROM directory_rows r WHERE r.canonical_client_ref = p_client_ref AND r.local_client_id IS NOT NULL), '{}'::uuid[]) AS locals,
    COALESCE((SELECT array_agg(DISTINCT r.normalized_name) FROM directory_rows r WHERE r.canonical_client_ref = p_client_ref AND r.normalized_name IS NOT NULL), '{}'::text[])
      || CASE WHEN p_client_ref LIKE 'name:%' THEN ARRAY[substr(p_client_ref, 6)] ELSE '{}'::text[] END AS names
),
activity_resolved AS (
  SELECT l.id, l.event_type, l.event_at, l.salesperson, l.customer_name, l.next_action_date, l.status,
    l.contact_occurred, l.created_at, l.updated_at, l.sales_user_id,
    COALESCE(by_code.client_ref, by_local.client_ref, by_name.client_ref,
      CASE WHEN l.customer_code IS NOT NULL THEN 'bina:' || l.customer_code::text END,
      CASE WHEN l.local_client_id IS NOT NULL THEN 'local:' || l.local_client_id::text END,
      'name:' || lower(trim(l.customer_name))) AS client_ref
  FROM public.sales_activity_logs l
  LEFT JOIN directory by_code ON l.customer_code IS NOT NULL AND by_code.customer_code = l.customer_code
  LEFT JOIN directory by_local ON l.local_client_id IS NOT NULL AND by_local.local_client_id = l.local_client_id
  LEFT JOIN unique_names by_name
    ON by_name.normalized_name = CASE WHEN l.customer_code IS NULL AND l.local_client_id IS NULL THEN lower(trim(l.customer_name)) END
  WHERE l.customer_code = (SELECT k.code FROM keys k)
     OR l.local_client_id = (SELECT k.local_id FROM keys k)
     OR (l.local_client_id IS NOT NULL AND l.local_client_id = ANY ((SELECT k.locals FROM keys k)::uuid[]))
     OR (l.customer_code IS NULL AND l.local_client_id IS NULL AND lower(trim(l.customer_name)) = ANY ((SELECT k.names FROM keys k)::text[]))
),
activity_rollup AS (
  SELECT
    client_ref,
    count(*) AS activity_count,
    max(event_at) AS last_activity_at,
    (array_agg(id ORDER BY event_at DESC, created_at DESC))[1] AS last_activity_id,
    (array_agg(sales_user_id ORDER BY event_at DESC, created_at DESC) FILTER (WHERE sales_user_id IS NOT NULL))[1] AS last_activity_sales_user_id,
    (array_agg(salesperson ORDER BY event_at DESC, created_at DESC) FILTER (WHERE NULLIF(trim(salesperson), '') IS NOT NULL))[1] AS last_activity_salesperson,
    (array_agg(event_type ORDER BY event_at DESC, created_at DESC))[1] AS last_activity_type,
    (array_agg(status ORDER BY event_at DESC, created_at DESC))[1] AS last_activity_status,
    (array_agg(customer_name ORDER BY event_at DESC, created_at DESC))[1] AS last_customer_name,
    min(next_action_date) FILTER (WHERE status IN ('new', 'open', 'follow_up') AND next_action_date IS NOT NULL) AS next_action_date,
    max(event_at) FILTER (WHERE contact_occurred IS TRUE OR (contact_occurred IS NULL AND event_type IN ('meeting', 'call', 'sale', 'follow_up'))) AS last_human_contact_at,
    (array_agg(CASE WHEN contact_occurred IS TRUE THEN 'exact' ELSE 'inferred' END ORDER BY event_at DESC, created_at DESC)
      FILTER (WHERE contact_occurred IS TRUE OR (contact_occurred IS NULL AND event_type IN ('meeting', 'call', 'sale', 'follow_up'))))[1] AS last_human_contact_confidence,
    max(updated_at) AS activity_freshness_at
  FROM activity_resolved
  GROUP BY client_ref
),
-- Invoices per BINA code, and per normalized name when the invoice has no code (one pass over the invoices; the
-- names are only lowered for code-less rows), then mapped to the client and summed: the same per-client count and
-- maxima as grouping every invoice row by its resolved client.
invoice_keys AS (
  SELECT s.customer_code,
    CASE WHEN s.customer_code IS NULL THEN lower(trim(s.customer_name)) END AS normalized_name,
    count(*) AS invoice_count, max(s.invoice_at) AS last_invoice_at, max(s.synced_at) AS invoice_freshness_at
  FROM public.mart_bina_sales_status s
  WHERE (s.customer_code IS NOT NULL OR NULLIF(trim(s.customer_name), '') IS NOT NULL)
    AND (s.customer_code = (SELECT k.code FROM keys k)
      OR (s.customer_code IS NULL AND lower(trim(s.customer_name)) = ANY ((SELECT k.names FROM keys k)::text[])))
  GROUP BY 1, 2
),
invoice_rollup AS (
  SELECT
    COALESCE(
      CASE WHEN k.customer_code IS NOT NULL THEN 'bina:' || k.customer_code::text END,
      matched.client_ref,
      'name:' || k.normalized_name) AS client_ref,
    sum(k.invoice_count)::bigint AS invoice_count,
    max(k.last_invoice_at) AS last_invoice_at,
    max(k.invoice_freshness_at) AS invoice_freshness_at
  FROM invoice_keys k
  LEFT JOIN unique_names matched ON k.customer_code IS NULL AND matched.normalized_name = k.normalized_name
  GROUP BY 1
),
client_universe AS (
  SELECT directory.client_ref FROM directory WHERE directory.client_ref = p_client_ref
  UNION
  SELECT activity_rollup.client_ref FROM activity_rollup
  UNION
  SELECT invoice_rollup.client_ref FROM invoice_rollup
)
SELECT
  u.client_ref,
  d.local_client_id,
  d.customer_code,
  COALESCE(d.customer_name, r.last_customer_name, u.client_ref) AS customer_name,
  d.customer_group,
  d.customer_status,
  d.area,
  d.bookkeeping_no,
  d.tax_id,
  d.contact_person,
  d.phone,
  d.mobile,
  d.email,
  d.opened_at,
  d.directory_source,
  a.sales_user_id AS account_manager_sales_user_id,
  COALESCE(a.account_manager_name, d.directory_salesperson) AS account_manager,
  COALESCE(a.ownership_source, d.directory_source, 'missing') AS ownership_source,
  CASE
    WHEN a.id IS NOT NULL THEN a.ownership_confidence
    WHEN NULLIF(trim(d.directory_salesperson), '') IS NOT NULL THEN 'inferred'
    ELSE 'missing_data'
  END AS ownership_confidence,
  r.last_activity_id,
  r.last_activity_at,
  r.last_activity_sales_user_id,
  r.last_activity_salesperson,
  r.last_activity_type,
  r.last_activity_status,
  r.next_action_date,
  COALESCE(r.activity_count, 0)::bigint AS activity_count,
  r.last_human_contact_at,
  CASE WHEN r.last_human_contact_at IS NOT NULL THEN 'contacted' ELSE 'unknown_before_crm_rollout' END AS contact_state,
  CASE
    WHEN r.last_human_contact_at IS NULL THEN 'unknown'
    WHEN r.last_human_contact_at >= now() - interval '90 days' THEN 'active'
    WHEN r.last_human_contact_at >= now() - interval '180 days' THEN 'attention'
    ELSE 'dormant'
  END AS dormancy_bucket,
  CASE WHEN r.last_human_contact_at IS NULL THEN NULL::integer
    ELSE GREATEST(0, now()::date - r.last_human_contact_at::date) END AS days_since_last_human_contact,
  COALESCE(i.invoice_count, 0)::bigint AS current_invoice_row_count,
  i.last_invoice_at,
  GREATEST(r.last_activity_at, i.last_invoice_at) AS last_commercial_activity_at,
  'gestelit_only'::text AS contact_coverage_scope,
  false AS is_complete_contact_history,
  COALESCE(r.last_human_contact_confidence, 'missing_data') AS contact_confidence,
  'היסטוריית הפניות מבוססת על דיווחי גסטליט בלבד; טרם סונכרנה היסטוריית CRM מלאה מ-BINA'::text AS coverage_note,
  GREATEST(d.directory_updated_at, r.activity_freshness_at, i.invoice_freshness_at) AS data_freshness_at
FROM client_universe u
LEFT JOIN directory d ON d.client_ref = u.client_ref
LEFT JOIN public.sales_account_assignments a ON a.client_ref = u.client_ref AND a.valid_to IS NULL
LEFT JOIN activity_rollup r ON r.client_ref = u.client_ref
LEFT JOIN invoice_rollup i ON i.client_ref = u.client_ref
WHERE u.client_ref = p_client_ref
$function$;

CREATE OR REPLACE FUNCTION public.get_sales_client_activities(p_client_ref text)
RETURNS SETOF public.mart_sales_activity_scoped
LANGUAGE sql STABLE ROWS 100
SET search_path TO 'public', 'pg_catalog'
AS $function$
WITH directory_rows AS (
  SELECT COALESCE(
      CASE WHEN d.customer_code IS NOT NULL THEN 'bina:' || d.customer_code::text END,
      CASE WHEN d.local_client_id IS NOT NULL THEN 'local:' || d.local_client_id::text END,
      d.client_ref) AS canonical_client_ref,
    d.local_client_id, lower(trim(d.customer_name)) AS normalized_name
  FROM public.mart_sales_client_directory d
  -- Only rows whose canonical key can be this one ('bina:' + code, else 'local:' + id, else the row's own key).
  WHERE d.customer_code = CASE WHEN p_client_ref ~ '^bina:-?[0-9]{1,18}$' THEN substr(p_client_ref, 6)::bigint END
     OR (d.customer_code IS NULL AND d.local_client_id IS NOT NULL AND 'local:' || d.local_client_id::text = p_client_ref)
     OR (d.customer_code IS NULL AND d.local_client_id IS NULL AND d.client_ref = p_client_ref)
),
-- The client's identity: the local ids and names of its directory rows (all of them, before de-duplication) and
-- the code, local id or name in the key itself. Every activity or invoice that can resolve to this client matches
-- one of these (by_code: the code; by_local: a local id of its directory rows; by_name: a name of its directory
-- rows; the fallbacks: the key), so only those rows are read; each is then resolved with exactly the expressions of
-- sales_client_profile_rows().
keys AS (
  SELECT
    CASE WHEN p_client_ref ~ '^bina:-?[0-9]{1,18}$' THEN substr(p_client_ref, 6)::bigint END AS code,
    CASE WHEN p_client_ref ~* '^local:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN substr(p_client_ref, 7)::uuid END AS local_id,
    COALESCE((SELECT array_agg(DISTINCT r.local_client_id) FROM directory_rows r WHERE r.canonical_client_ref = p_client_ref AND r.local_client_id IS NOT NULL), '{}'::uuid[]) AS locals,
    COALESCE((SELECT array_agg(DISTINCT r.normalized_name) FROM directory_rows r WHERE r.canonical_client_ref = p_client_ref AND r.normalized_name IS NOT NULL), '{}'::text[])
      || CASE WHEN p_client_ref LIKE 'name:%' THEN ARRAY[substr(p_client_ref, 6)] ELSE '{}'::text[] END AS names
)
SELECT r.id,
    r.sales_user_id,
    r.event_type,
    r.event_at,
    r.salesperson,
    r.customer_name,
    r.customer_code,
    r.local_client_id,
    r.contact_person,
    r.raw_note,
    r.ai_summary,
    r.ai_next_action,
    r.next_action_date,
    r.estimated_revenue,
    r.actual_revenue,
    r.currency,
    r.status,
    r.source,
    r.contact_occurred,
    r.contact_occurred IS TRUE OR r.contact_occurred IS NULL AND (r.event_type = ANY (ARRAY['meeting'::text, 'call'::text, 'sale'::text, 'follow_up'::text])) AS is_human_touch,
        CASE
            WHEN r.contact_occurred IS TRUE THEN 'exact'::text
            WHEN r.contact_occurred IS NULL AND (r.event_type = ANY (ARRAY['meeting'::text, 'call'::text, 'sale'::text, 'follow_up'::text])) THEN 'inferred'::text
            ELSE 'missing_data'::text
        END AS touch_confidence,
    r.portal_submitted_at,
    r.linked_bina_invoice_no,
    r.linked_bina_order_no,
    r.linked_bina_delivery_no,
    r.ai_confidence,
    r.metadata,
        CASE
            WHEN p.client_ref IS NOT NULL THEN p.customer_group
            ELSE NULL::text
        END AS customer_group,
        CASE
            WHEN p.client_ref IS NOT NULL THEN p.area
            ELSE NULL::text
        END AS area,
    r.client_ref AS client_key,
    r.client_ref,
        CASE
            WHEN p.client_ref IS NOT NULL THEN p.account_manager_sales_user_id
            ELSE NULL::uuid
        END AS account_manager_sales_user_id,
        CASE
            WHEN p.client_ref IS NOT NULL THEN p.account_manager
            ELSE NULL::text
        END AS account_manager,
        CASE
            WHEN p.client_ref IS NOT NULL THEN p.ownership_source
            ELSE NULL::text
        END AS ownership_source,
        CASE
            WHEN p.client_ref IS NOT NULL THEN p.ownership_confidence
            ELSE NULL::text
        END AS ownership_confidence,
        CASE
            WHEN p.client_ref IS NOT NULL THEN p.dormancy_bucket
            ELSE NULL::text
        END AS dormancy_bucket,
    'gestelit_only'::text AS coverage_scope,
    false AS is_complete_contact_history,
    r.created_at,
    r.updated_at
   FROM ( SELECT r0.*
           FROM mart_sales_activity_client_ref r0
          WHERE r0.customer_code = (SELECT k.code FROM keys k)
             OR r0.local_client_id = (SELECT k.local_id FROM keys k)
             OR (r0.local_client_id IS NOT NULL AND r0.local_client_id = ANY ((SELECT k.locals FROM keys k)::uuid[]))
             OR (r0.customer_code IS NULL AND r0.local_client_id IS NULL AND lower(TRIM(BOTH FROM r0.customer_name)) = ANY ((SELECT k.names FROM keys k)::text[]))) r
     LEFT JOIN ( SELECT DISTINCT ON (pr.client_ref) pr.client_ref,
            pr.local_client_id,
            pr.customer_code,
            pr.customer_name,
            pr.customer_group,
            pr.customer_status,
            pr.area,
            pr.bookkeeping_no,
            pr.tax_id,
            pr.contact_person,
            pr.phone,
            pr.mobile,
            pr.email,
            pr.opened_at,
            pr.directory_source,
            pr.account_manager_sales_user_id,
            pr.account_manager,
            pr.ownership_source,
            pr.ownership_confidence,
            pr.last_activity_id,
            pr.last_activity_at,
            pr.last_activity_sales_user_id,
            pr.last_activity_salesperson,
            pr.last_activity_type,
            pr.last_activity_status,
            pr.next_action_date,
            pr.activity_count,
            pr.last_human_contact_at,
            pr.contact_state,
            pr.dormancy_bucket,
            pr.days_since_last_human_contact,
            pr.current_invoice_row_count,
            pr.last_invoice_at,
            pr.last_commercial_activity_at,
            pr.contact_coverage_scope,
            pr.is_complete_contact_history,
            pr.contact_confidence,
            pr.coverage_note,
            pr.data_freshness_at
           FROM get_sales_client_profile(p_client_ref) pr
          ORDER BY pr.client_ref) p ON p.client_ref = r.client_ref
  WHERE r.client_ref = p_client_ref
$function$;

CREATE OR REPLACE FUNCTION public.get_sales_touch_labels(p_ids uuid[])
RETURNS SETOF public.mart_sales_touch_sequence
LANGUAGE sql STABLE ROWS 200
SET search_path TO 'public', 'pg_catalog'
AS $function$
SELECT s.* FROM (
WITH targets AS (
         -- One row per (client_key, event_type) partition: only the part of the identity the key uses is kept.
         SELECT DISTINCT l.customer_code,
            CASE WHEN l.customer_code IS NULL THEN l.local_client_id END AS local_client_id,
            CASE WHEN l.customer_code IS NULL AND l.local_client_id IS NULL THEN lower(TRIM(BOTH FROM l.customer_name)) END AS normalized_name,
            l.event_type
           FROM sales_activity_logs l
          WHERE l.id = ANY (p_ids)
        ), partitions AS (
         -- Every activity in the (client_key, event_type) partitions of the given activities: the same client_key
         -- (code, else local id, else name) and the same event type.
         SELECT l.* FROM sales_activity_logs l JOIN targets t
           ON t.customer_code IS NOT NULL AND l.customer_code = t.customer_code AND l.event_type IS NOT DISTINCT FROM t.event_type
         UNION ALL
         SELECT l.* FROM sales_activity_logs l JOIN targets t
           ON t.customer_code IS NULL AND t.local_client_id IS NOT NULL AND l.customer_code IS NULL AND l.local_client_id = t.local_client_id
          AND l.event_type IS NOT DISTINCT FROM t.event_type
         UNION ALL
         SELECT l.* FROM sales_activity_logs l JOIN targets t
           ON t.customer_code IS NULL AND t.local_client_id IS NULL AND l.customer_code IS NULL AND l.local_client_id IS NULL
          AND lower(TRIM(BOTH FROM l.customer_name)) IS NOT DISTINCT FROM t.normalized_name AND l.event_type IS NOT DISTINCT FROM t.event_type
        ), keyed AS (
         SELECT l.id,
            COALESCE('bina:'::text || l.customer_code::text, 'local:'::text || l.local_client_id::text, 'name:'::text || lower(TRIM(BOTH FROM l.customer_name))) AS client_key,
            l.customer_code,
            l.local_client_id,
            l.sales_user_id,
            l.event_type,
            l.event_at,
            l.created_at
           FROM partitions l
        )
 SELECT k.id AS activity_id,
    k.client_key,
    k.customer_code,
    k.local_client_id,
    k.sales_user_id,
    k.event_type,
    k.event_at,
    row_number() OVER w AS touch_no,
    count(*) OVER (PARTITION BY k.client_key, k.event_type) AS touch_count,
    (
        CASE k.event_type
            WHEN 'call'::text THEN 'שיחה'::text
            WHEN 'meeting'::text THEN 'פגישה'::text
            WHEN 'email'::text THEN 'מייל'::text
            WHEN 'sale'::text THEN 'מכירה'::text
            WHEN 'lead'::text THEN 'ליד'::text
            WHEN 'follow_up'::text THEN 'פולואפ'::text
            ELSE k.event_type
        END || ' '::text) || row_number() OVER w::text AS touch_label
   FROM keyed k
  WINDOW w AS (PARTITION BY k.client_key, k.event_type ORDER BY k.event_at, k.created_at, k.id)
) s
WHERE s.activity_id = ANY (p_ids)
$function$;

COMMENT ON FUNCTION public.get_sales_client_profile(text) IS
  'mart_sales_client_profile for one client_ref (0 or 1 row): sales_client_profile_rows() reading only the activities and invoices that can resolve to it.';
COMMENT ON FUNCTION public.get_sales_client_activities(text) IS
  'mart_sales_activity_scoped rows of one client_ref, without computing every client''s profile.';
COMMENT ON FUNCTION public.get_sales_touch_labels(uuid[]) IS
  'mart_sales_touch_sequence rows of the given activity ids, numbering only their (client, event type) partitions.';
REVOKE ALL ON FUNCTION public.get_sales_client_profile(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_sales_client_activities(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_sales_touch_labels(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_sales_client_profile(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_sales_client_activities(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_sales_touch_labels(uuid[]) TO service_role;
COMMIT;
NOTIFY pgrst, 'reload schema';
