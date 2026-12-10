-- Sales feed disk IO (follow-up to 20261213100000_disk_io_budget). Same views, same columns, same rows.
-- The activity feed (mart_sales_activity_scoped: event_at range, ORDER BY event_at DESC, exact count) and the client
-- list (mart_sales_client_activity_scoped ORDER BY combined_score) spilled 2.6k / 4.6k temp blocks per call at the
-- instance's 2MB work_mem and took ~0.9 s / ~1.5 s, because:
--  * every read built the whole client profile (all activities + all invoices) two or three times: once inside
--    mart_sales_client_touch_history, once more for the feed's own customer_group / area / dormancy join, and again
--    for the client list's invoice join;
--  * each activity found its directory client through a LATERAL subquery over the materialized directory CTE: a
--    full scan of ~2.6k directory rows per distinct customer (~0.35 s per profile);
--  * the profile's per-client rollup sorted every activity row in 2MB (external merge).
-- Now:
--  1. sales_client_profile_rows(): the profile, computed once per read, in one SQL function with function-local
--     work_mem (no temp files). The directory match is three hash joins with the identical rule: a directory
--     client with the activity's customer code first, else the one with its local client id, else (only when the
--     activity has neither) the one directory client whose normalized name is unique. Customer code and local
--     client id are unique across the directory's representatives (the canonical ref is built from them), so
--     each join finds at most one row, which is exactly what the old ORDER BY ... LIMIT 1 picked. The
--     customer-name fallback (latest activity's name) comes from the same rollup instead of a subquery per client;
--     invoices are counted per BINA code / code-less name first and then per client (same counts and maxima).
--     mart_sales_client_profile reads it (same columns).
--  2. mart_sales_activity_client_ref: every activity with the client_ref mart_sales_client_touch_history gave it
--     (its own directory choice, newest row per client, kept as before), as a plain view, so event_at / user
--     filters still reach the sales_activity_logs indexes.
--  3. mart_sales_client_touch_history and mart_sales_activity_scoped read (2) and join the profile once (the old
--     scoped view joined the touch history, the activity table again and the profile again). The join is written
--     so the planner can see it is unique (DISTINCT ON client_ref): the feed's exact count for "mine" / "team"
--     then reads no profile at all. Profile columns go through CASE WHEN p.client_ref IS NOT NULL (same value) so a
--     my_customers filter keeps the profile on the hashed side of a LEFT JOIN.
--  4. sales_client_activity_rows(): the client list in one function (profile once, activity money from (2),
--     invoice money summed per match key, then joined by the same equality key); mart_sales_client_activity_scoped
--     reads it (same columns).
-- Local copy, production volumes (21k activities, 30k invoices, 2.6k clients), work_mem 2184kB, PostgREST page +
-- exact count in one statement: feed 30d 3.1 s / 8.8k buffers / 5.5k temp blocks -> 79 ms / 2.3k / 0; my_customers
-- 3.1 s -> 135 ms / 4.0k / 0; client list top 20 3.4 s / 292k temp -> 79 ms / 3.2k / 0 (scripts/perf/disk-io).
-- Per-rep scoping is unchanged: these views never filtered by user; the app applies sales_user_id /
-- account_manager_sales_user_id / client_ref filters through the service role, and those columns carry the same
-- values. The column lists and types of all four views are unchanged (CREATE OR REPLACE VIEW checks this), so the
-- PostgREST computed fields (customer_name_search_key(...) etc.) and every caller keep working.
-- Idempotent: every statement can run again.
BEGIN; SET LOCAL lock_timeout = '5s';

-------------------------------------------------------------------------------------------------------------
-- 1. The client profile, once.
-------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sales_client_profile_rows()
RETURNS TABLE (
  client_ref text, local_client_id uuid, customer_code integer, customer_name text, customer_group text,
  customer_status text, area text, bookkeeping_no text, tax_id text, contact_person text, phone text, mobile text,
  email text, opened_at date, directory_source text, account_manager_sales_user_id uuid, account_manager text,
  ownership_source text, ownership_confidence text, last_activity_id uuid, last_activity_at timestamptz,
  last_activity_sales_user_id uuid, last_activity_salesperson text, last_activity_type text,
  last_activity_status text, next_action_date date, activity_count bigint, last_human_contact_at timestamptz,
  contact_state text, dormancy_bucket text, days_since_last_human_contact integer,
  current_invoice_row_count bigint, last_invoice_at timestamptz, last_commercial_activity_at timestamptz,
  contact_coverage_scope text, is_complete_contact_history boolean, contact_confidence text, coverage_note text,
  data_freshness_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_catalog
SET work_mem = '32MB'
ROWS 3000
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
  WHERE s.customer_code IS NOT NULL OR NULLIF(trim(s.customer_name), '') IS NOT NULL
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
  SELECT directory.client_ref FROM directory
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
$function$;

REVOKE ALL ON FUNCTION public.sales_client_profile_rows() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sales_client_profile_rows() TO service_role;

CREATE OR REPLACE VIEW public.mart_sales_client_profile AS
SELECT p.client_ref, p.local_client_id, p.customer_code, p.customer_name, p.customer_group, p.customer_status,
  p.area, p.bookkeeping_no, p.tax_id, p.contact_person, p.phone, p.mobile, p.email, p.opened_at,
  p.directory_source, p.account_manager_sales_user_id, p.account_manager, p.ownership_source,
  p.ownership_confidence, p.last_activity_id, p.last_activity_at, p.last_activity_sales_user_id,
  p.last_activity_salesperson, p.last_activity_type, p.last_activity_status, p.next_action_date, p.activity_count,
  p.last_human_contact_at, p.contact_state, p.dormancy_bucket, p.days_since_last_human_contact,
  p.current_invoice_row_count, p.last_invoice_at, p.last_commercial_activity_at, p.contact_coverage_scope,
  p.is_complete_contact_history, p.contact_confidence, p.coverage_note, p.data_freshness_at
FROM public.sales_client_profile_rows() p;

-------------------------------------------------------------------------------------------------------------
-- 2. Each activity's client_ref, as mart_sales_client_touch_history resolved it (directory: newest row per
--    canonical client; same three-step match as in (1)). A plain view: filters on activity columns reach the
--    sales_activity_logs indexes.
-------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.mart_sales_activity_client_ref AS
WITH directory AS (
  SELECT DISTINCT ON (rows.canonical_client_ref)
    rows.canonical_client_ref AS client_ref, rows.local_client_id, rows.customer_code, rows.normalized_name
  FROM (
    SELECT
      COALESCE(
        CASE WHEN d.customer_code IS NOT NULL THEN 'bina:' || d.customer_code::text END,
        CASE WHEN d.local_client_id IS NOT NULL THEN 'local:' || d.local_client_id::text END,
        d.client_ref) AS canonical_client_ref,
      d.local_client_id, d.customer_code, lower(trim(d.customer_name)) AS normalized_name, d.updated_at
    FROM public.mart_sales_client_directory d
  ) rows
  ORDER BY rows.canonical_client_ref, rows.updated_at DESC NULLS LAST
),
unique_names AS (
  SELECT normalized_name, min(client_ref) AS client_ref
  FROM directory
  GROUP BY normalized_name
  HAVING count(*) = 1
)
SELECT l.id, l.event_type, l.event_at, l.salesperson, l.customer_name, l.customer_code, l.contact_person,
  l.raw_note, l.ai_summary, l.ai_next_action, l.next_action_date, l.estimated_revenue, l.actual_revenue,
  l.currency, l.status, l.source, l.linked_bina_invoice_no, l.linked_bina_order_no, l.linked_bina_delivery_no,
  l.ai_confidence, l.metadata, l.created_at, l.updated_at, l.sales_user_id, l.portal_submitted_at,
  l.local_client_id, l.contact_occurred,
  COALESCE(by_code.client_ref, by_local.client_ref, by_name.client_ref,
    CASE WHEN l.customer_code IS NOT NULL THEN 'bina:' || l.customer_code::text END,
    CASE WHEN l.local_client_id IS NOT NULL THEN 'local:' || l.local_client_id::text END,
    'name:' || lower(trim(l.customer_name))) AS client_ref
FROM public.sales_activity_logs l
-- DISTINCT ON states what is already true (a code / local client id belongs to one directory client), so the
-- planner may drop these joins when a query does not read client_ref (e.g. the feed's exact count).
LEFT JOIN (SELECT DISTINCT ON (d.customer_code) d.customer_code, d.client_ref FROM directory d
           WHERE d.customer_code IS NOT NULL ORDER BY d.customer_code) by_code
  ON by_code.customer_code = l.customer_code
LEFT JOIN (SELECT DISTINCT ON (d.local_client_id) d.local_client_id, d.client_ref FROM directory d
           WHERE d.local_client_id IS NOT NULL ORDER BY d.local_client_id) by_local
  ON by_local.local_client_id = l.local_client_id
LEFT JOIN unique_names by_name
  ON by_name.normalized_name = CASE WHEN l.customer_code IS NULL AND l.local_client_id IS NULL THEN lower(trim(l.customer_name)) END;

REVOKE ALL ON public.mart_sales_activity_client_ref FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.mart_sales_activity_client_ref TO service_role;

-------------------------------------------------------------------------------------------------------------
-- 3. Touch history and the activity feed: one pass over the activities, one profile join.
-------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.mart_sales_client_touch_history AS
SELECT r.id AS activity_id,
  r.client_ref,
  r.customer_code,
  r.local_client_id,
  r.customer_name,
  CASE WHEN p.client_ref IS NOT NULL THEN p.account_manager_sales_user_id END AS account_manager_sales_user_id,
  CASE WHEN p.client_ref IS NOT NULL THEN p.account_manager END AS account_manager,
  CASE WHEN p.client_ref IS NOT NULL THEN p.ownership_source END AS ownership_source,
  CASE WHEN p.client_ref IS NOT NULL THEN p.ownership_confidence END AS ownership_confidence,
  r.sales_user_id AS activity_sales_user_id,
  r.salesperson AS activity_salesperson,
  r.event_type,
  r.event_at,
  r.status,
  r.contact_person,
  r.raw_note,
  r.ai_summary,
  r.ai_next_action,
  r.next_action_date,
  r.estimated_revenue,
  r.actual_revenue,
  r.currency,
  r.source,
  r.contact_occurred,
  r.contact_occurred IS TRUE OR (r.contact_occurred IS NULL AND r.event_type IN ('meeting', 'call', 'sale', 'follow_up')) AS is_human_touch,
  CASE
    WHEN r.contact_occurred IS TRUE THEN 'exact'
    WHEN r.contact_occurred IS NULL AND r.event_type IN ('meeting', 'call', 'sale', 'follow_up') THEN 'inferred'
    ELSE 'missing_data'
  END AS touch_confidence,
  'gestelit_only'::text AS coverage_scope,
  false AS is_complete_contact_history,
  r.created_at,
  r.updated_at
FROM public.mart_sales_activity_client_ref r
-- One profile row per client_ref (a UNION in the profile already guarantees it); DISTINCT ON lets the planner see
-- that and skip the profile when a query reads none of its columns (the feed's exact count for "mine" / "team").
-- The profile columns are read through CASE WHEN p.client_ref IS NOT NULL (the same value: a joined profile row
-- always has its client_ref) so a filter on them (my_customers: account_manager_sales_user_id = rep) keeps this a
-- LEFT JOIN with the profile hashed once; as a plain column the filter turns it into an inner join and the planner,
-- with no statistics on a function result, may loop over the activities once per profile row.
LEFT JOIN (SELECT DISTINCT ON (pr.client_ref) pr.* FROM public.mart_sales_client_profile pr ORDER BY pr.client_ref) p
  ON p.client_ref = r.client_ref;

CREATE OR REPLACE VIEW public.mart_sales_activity_scoped AS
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
  r.contact_occurred IS TRUE OR (r.contact_occurred IS NULL AND r.event_type IN ('meeting', 'call', 'sale', 'follow_up')) AS is_human_touch,
  CASE
    WHEN r.contact_occurred IS TRUE THEN 'exact'
    WHEN r.contact_occurred IS NULL AND r.event_type IN ('meeting', 'call', 'sale', 'follow_up') THEN 'inferred'
    ELSE 'missing_data'
  END AS touch_confidence,
  r.portal_submitted_at,
  r.linked_bina_invoice_no,
  r.linked_bina_order_no,
  r.linked_bina_delivery_no,
  r.ai_confidence,
  r.metadata,
  CASE WHEN p.client_ref IS NOT NULL THEN p.customer_group END AS customer_group,
  CASE WHEN p.client_ref IS NOT NULL THEN p.area END AS area,
  r.client_ref AS client_key,
  r.client_ref,
  CASE WHEN p.client_ref IS NOT NULL THEN p.account_manager_sales_user_id END AS account_manager_sales_user_id,
  CASE WHEN p.client_ref IS NOT NULL THEN p.account_manager END AS account_manager,
  CASE WHEN p.client_ref IS NOT NULL THEN p.ownership_source END AS ownership_source,
  CASE WHEN p.client_ref IS NOT NULL THEN p.ownership_confidence END AS ownership_confidence,
  CASE WHEN p.client_ref IS NOT NULL THEN p.dormancy_bucket END AS dormancy_bucket,
  'gestelit_only'::text AS coverage_scope,
  false AS is_complete_contact_history,
  r.created_at,
  r.updated_at
FROM public.mart_sales_activity_client_ref r
-- Same profile join as mart_sales_client_touch_history above.
LEFT JOIN (SELECT DISTINCT ON (pr.client_ref) pr.* FROM public.mart_sales_client_profile pr ORDER BY pr.client_ref) p
  ON p.client_ref = r.client_ref;

-------------------------------------------------------------------------------------------------------------
-- 4. The client list, once (profile once; activity money by the touch-history client_ref; invoice money by the
--    equality key of 20261213100000).
-------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sales_client_activity_rows()
RETURNS TABLE (
  customer_code integer, customer_name text, invoice_count integer, invoice_revenue numeric,
  last_invoice_at timestamptz, activity_count integer, estimated_pipeline numeric, last_activity_at timestamptz,
  salesperson text, customer_group text, customer_status text, bookkeeping_no text, opened_at date,
  name_source text, combined_score numeric, local_client_id uuid, contact_person text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_catalog
SET work_mem = '32MB'
ROWS 3000
AS $function$
WITH profile AS MATERIALIZED (
  SELECT * FROM public.sales_client_profile_rows()
),
activity_money AS (
  SELECT
    r.client_ref,
    COALESCE(SUM(r.estimated_revenue) FILTER (WHERE r.status IN ('new', 'open', 'follow_up')), 0)::numeric AS estimated_pipeline,
    COALESCE(SUM(r.actual_revenue) FILTER (WHERE r.status = 'won'), 0)::numeric AS won_revenue
  FROM public.mart_sales_activity_client_ref r
  GROUP BY r.client_ref
),
-- Invoice totals per match key (BINA code, else normalized name), summed once per key and then joined to the
-- profile by the same key as 20261213100000: per client, the same sum as joining every invoice row.
invoice_keys AS (
  SELECT s.customer_code,
    CASE WHEN s.customer_code IS NULL THEN lower(trim(s.customer_name)) END AS normalized_name,
    SUM(s.total_amount) AS total_amount
  FROM public.mart_bina_sales_status s
  GROUP BY 1, 2
),
invoice_money AS (
  SELECT
    p.client_ref,
    COALESCE(SUM(k.total_amount), 0)::numeric AS invoice_revenue
  FROM profile p
  JOIN invoice_keys k
    ON CASE WHEN k.customer_code IS NOT NULL THEN 'c:' || k.customer_code::text ELSE 'n:' || k.normalized_name END
     = CASE WHEN p.customer_code IS NOT NULL THEN 'c:' || p.customer_code::text ELSE 'n:' || lower(trim(p.customer_name)) END
  GROUP BY p.client_ref
)
SELECT
  p.customer_code,
  p.customer_name,
  p.current_invoice_row_count::integer AS invoice_count,
  COALESCE(i.invoice_revenue, 0)::numeric AS invoice_revenue,
  p.last_invoice_at,
  p.activity_count::integer AS activity_count,
  COALESCE(a.estimated_pipeline, 0)::numeric AS estimated_pipeline,
  p.last_activity_at,
  p.account_manager AS salesperson,
  p.customer_group,
  p.customer_status,
  p.bookkeeping_no,
  p.opened_at,
  COALESCE(p.directory_source, CASE WHEN p.activity_count > 0 THEN 'manual_activity' ELSE 'bina' END) AS name_source,
  (
    COALESCE(i.invoice_revenue, 0)
    + COALESCE(a.estimated_pipeline, 0)
    + COALESCE(a.won_revenue, 0)
    + (p.activity_count::numeric * 1000)
    + (p.current_invoice_row_count::numeric * 250)
  ) AS combined_score,
  p.local_client_id,
  p.contact_person
FROM profile p
LEFT JOIN activity_money a ON a.client_ref = p.client_ref
LEFT JOIN invoice_money i ON i.client_ref = p.client_ref
$function$;

REVOKE ALL ON FUNCTION public.sales_client_activity_rows() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sales_client_activity_rows() TO service_role;

CREATE OR REPLACE VIEW public.mart_sales_client_activity_scoped AS
SELECT c.customer_code, c.customer_name, c.invoice_count, c.invoice_revenue, c.last_invoice_at, c.activity_count,
  c.estimated_pipeline, c.last_activity_at, c.salesperson, c.customer_group, c.customer_status, c.bookkeeping_no,
  c.opened_at, c.name_source, c.combined_score, c.local_client_id, c.contact_person
FROM public.sales_client_activity_rows() c;

COMMIT;
NOTIFY pgrst, 'reload schema';
