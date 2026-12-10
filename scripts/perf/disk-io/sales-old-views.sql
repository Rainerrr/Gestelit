-- The sales views exactly as production has them before 20261214100000_sales_feed_profile_once.sql (pg_get_viewdef
-- of the live definitions), as gen_old.* copies: equivalence.sql compares every new view against them in the same
-- statement (same now(), same snapshot). Run on a local copy before or after the migration.
\set ON_ERROR_STOP 1
SET client_min_messages = warning;
DROP SCHEMA IF EXISTS gen_old CASCADE;
CREATE SCHEMA gen_old;
SET search_path = gen_old, public;
CREATE VIEW gen_old.mart_sales_client_profile AS
 WITH directory_rows AS (
         SELECT COALESCE(
                CASE
                    WHEN d_1.customer_code IS NOT NULL THEN 'bina:'::text || d_1.customer_code::text
                    ELSE NULL::text
                END,
                CASE
                    WHEN d_1.local_client_id IS NOT NULL THEN 'local:'::text || d_1.local_client_id::text
                    ELSE NULL::text
                END, d_1.client_ref) AS canonical_client_ref,
            d_1.client_ref,
            d_1.local_client_id,
            d_1.customer_code,
            d_1.customer_code_text,
            d_1.customer_name,
            d_1.customer_group,
            d_1.status,
            d_1.area,
            d_1.bookkeeping_no,
            d_1.tax_id,
            d_1.contact_person,
            d_1.phone,
            d_1.mobile,
            d_1.email,
            d_1.salesperson,
            d_1.opened_at,
            d_1.source,
            d_1.sync_status,
            d_1.source_filename,
            d_1.source_updated_at,
            d_1.imported_at,
            d_1.updated_at,
            lower(TRIM(BOTH FROM d_1.customer_name)) AS normalized_name,
                CASE
                    WHEN d_1.source = 'bina_index'::text THEN 0
                    ELSE 1
                END AS source_priority
           FROM mart_sales_client_directory d_1
        ), directory AS (
         SELECT DISTINCT ON (directory_rows.canonical_client_ref) directory_rows.canonical_client_ref AS client_ref,
            directory_rows.local_client_id,
            directory_rows.customer_code,
            directory_rows.customer_name,
            directory_rows.customer_group,
            directory_rows.status AS customer_status,
            directory_rows.area,
            directory_rows.bookkeeping_no,
            directory_rows.tax_id,
            directory_rows.contact_person,
            directory_rows.phone,
            directory_rows.mobile,
            directory_rows.email,
            directory_rows.salesperson AS directory_salesperson,
            directory_rows.opened_at,
            directory_rows.source AS directory_source,
            directory_rows.updated_at AS directory_updated_at,
            directory_rows.normalized_name
           FROM directory_rows
          ORDER BY directory_rows.canonical_client_ref, directory_rows.source_priority, directory_rows.updated_at DESC NULLS LAST
        ), activity_resolved AS (
         SELECT l.id,
            l.event_type,
            l.event_at,
            l.salesperson,
            l.customer_name,
            l.customer_code,
            l.contact_person,
            l.raw_note,
            l.ai_summary,
            l.ai_next_action,
            l.next_action_date,
            l.estimated_revenue,
            l.actual_revenue,
            l.currency,
            l.status,
            l.source,
            l.linked_bina_invoice_no,
            l.linked_bina_order_no,
            l.linked_bina_delivery_no,
            l.ai_confidence,
            l.metadata,
            l.created_at,
            l.updated_at,
            l.sales_user_id,
            l.portal_submitted_at,
            l.local_client_id,
            l.contact_occurred,
            l.last_edited_by_sales_user_id,
            COALESCE(matched.client_ref,
                CASE
                    WHEN l.customer_code IS NOT NULL THEN 'bina:'::text || l.customer_code::text
                    ELSE NULL::text
                END,
                CASE
                    WHEN l.local_client_id IS NOT NULL THEN 'local:'::text || l.local_client_id::text
                    ELSE NULL::text
                END, 'name:'::text || lower(TRIM(BOTH FROM l.customer_name))) AS client_ref
           FROM sales_activity_logs l
             LEFT JOIN LATERAL ( SELECT d_1.client_ref
                   FROM directory d_1
                  WHERE l.customer_code IS NOT NULL AND d_1.customer_code = l.customer_code OR l.local_client_id IS NOT NULL AND d_1.local_client_id = l.local_client_id OR l.customer_code IS NULL AND l.local_client_id IS NULL AND d_1.normalized_name = lower(TRIM(BOTH FROM l.customer_name)) AND 1 = (( SELECT count(*) AS count
                           FROM directory candidates
                          WHERE candidates.normalized_name = lower(TRIM(BOTH FROM l.customer_name))))
                  ORDER BY (d_1.customer_code = l.customer_code) DESC NULLS LAST, (d_1.local_client_id = l.local_client_id) DESC NULLS LAST, d_1.directory_updated_at DESC NULLS LAST
                 LIMIT 1) matched ON true
        ), activity_rollup AS (
         SELECT activity_resolved.client_ref,
            count(*) AS activity_count,
            max(activity_resolved.event_at) AS last_activity_at,
            (array_agg(activity_resolved.id ORDER BY activity_resolved.event_at DESC, activity_resolved.created_at DESC))[1] AS last_activity_id,
            (array_agg(activity_resolved.sales_user_id ORDER BY activity_resolved.event_at DESC, activity_resolved.created_at DESC) FILTER (WHERE activity_resolved.sales_user_id IS NOT NULL))[1] AS last_activity_sales_user_id,
            (array_agg(activity_resolved.salesperson ORDER BY activity_resolved.event_at DESC, activity_resolved.created_at DESC) FILTER (WHERE NULLIF(TRIM(BOTH FROM activity_resolved.salesperson), ''::text) IS NOT NULL))[1] AS last_activity_salesperson,
            (array_agg(activity_resolved.event_type ORDER BY activity_resolved.event_at DESC, activity_resolved.created_at DESC))[1] AS last_activity_type,
            (array_agg(activity_resolved.status ORDER BY activity_resolved.event_at DESC, activity_resolved.created_at DESC))[1] AS last_activity_status,
            min(activity_resolved.next_action_date) FILTER (WHERE (activity_resolved.status = ANY (ARRAY['new'::text, 'open'::text, 'follow_up'::text])) AND activity_resolved.next_action_date IS NOT NULL) AS next_action_date,
            max(activity_resolved.event_at) FILTER (WHERE activity_resolved.contact_occurred IS TRUE OR activity_resolved.contact_occurred IS NULL AND (activity_resolved.event_type = ANY (ARRAY['meeting'::text, 'call'::text, 'sale'::text, 'follow_up'::text]))) AS last_human_contact_at,
            (array_agg(
                CASE
                    WHEN activity_resolved.contact_occurred IS TRUE THEN 'exact'::text
                    ELSE 'inferred'::text
                END ORDER BY activity_resolved.event_at DESC, activity_resolved.created_at DESC) FILTER (WHERE activity_resolved.contact_occurred IS TRUE OR activity_resolved.contact_occurred IS NULL AND (activity_resolved.event_type = ANY (ARRAY['meeting'::text, 'call'::text, 'sale'::text, 'follow_up'::text]))))[1] AS last_human_contact_confidence,
            max(activity_resolved.updated_at) AS activity_freshness_at
           FROM activity_resolved
          GROUP BY activity_resolved.client_ref
        ), unique_invoice_names AS (
         SELECT directory.normalized_name,
            min(directory.client_ref) AS client_ref
           FROM directory
          GROUP BY directory.normalized_name
         HAVING count(*) = 1
        ), invoice_resolved AS (
         SELECT COALESCE(
                CASE
                    WHEN s.customer_code IS NOT NULL THEN 'bina:'::text || s.customer_code::text
                    ELSE NULL::text
                END, matched.client_ref, 'name:'::text || lower(TRIM(BOTH FROM s.customer_name))) AS client_ref,
            s.invoice_at,
            s.synced_at
           FROM mart_bina_sales_status s
             LEFT JOIN unique_invoice_names matched ON s.customer_code IS NULL AND matched.normalized_name = lower(TRIM(BOTH FROM s.customer_name))
          WHERE s.customer_code IS NOT NULL OR NULLIF(TRIM(BOTH FROM s.customer_name), ''::text) IS NOT NULL
        ), invoice_rollup AS (
         SELECT invoice_resolved.client_ref,
            count(*) AS invoice_count,
            max(invoice_resolved.invoice_at) AS last_invoice_at,
            max(invoice_resolved.synced_at) AS invoice_freshness_at
           FROM invoice_resolved
          GROUP BY invoice_resolved.client_ref
        ), client_universe AS (
         SELECT directory.client_ref
           FROM directory
        UNION
         SELECT activity_rollup.client_ref
           FROM activity_rollup
        UNION
         SELECT invoice_rollup.client_ref
           FROM invoice_rollup
        )
 SELECT u.client_ref,
    d.local_client_id,
    d.customer_code,
    COALESCE(d.customer_name, ( SELECT ar.customer_name
           FROM activity_resolved ar
          WHERE ar.client_ref = u.client_ref
          ORDER BY ar.event_at DESC, ar.created_at DESC
         LIMIT 1), u.client_ref) AS customer_name,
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
    COALESCE(a.ownership_source, d.directory_source, 'missing'::text) AS ownership_source,
        CASE
            WHEN a.id IS NOT NULL THEN a.ownership_confidence
            WHEN NULLIF(TRIM(BOTH FROM d.directory_salesperson), ''::text) IS NOT NULL THEN 'inferred'::text
            ELSE 'missing_data'::text
        END AS ownership_confidence,
    r.last_activity_id,
    r.last_activity_at,
    r.last_activity_sales_user_id,
    r.last_activity_salesperson,
    r.last_activity_type,
    r.last_activity_status,
    r.next_action_date,
    COALESCE(r.activity_count, 0::bigint) AS activity_count,
    r.last_human_contact_at,
        CASE
            WHEN r.last_human_contact_at IS NOT NULL THEN 'contacted'::text
            ELSE 'unknown_before_crm_rollout'::text
        END AS contact_state,
        CASE
            WHEN r.last_human_contact_at IS NULL THEN 'unknown'::text
            WHEN r.last_human_contact_at >= (now() - '90 days'::interval) THEN 'active'::text
            WHEN r.last_human_contact_at >= (now() - '180 days'::interval) THEN 'attention'::text
            ELSE 'dormant'::text
        END AS dormancy_bucket,
        CASE
            WHEN r.last_human_contact_at IS NULL THEN NULL::integer
            ELSE GREATEST(0, now()::date - r.last_human_contact_at::date)
        END AS days_since_last_human_contact,
    COALESCE(i.invoice_count, 0::bigint) AS current_invoice_row_count,
    i.last_invoice_at,
    GREATEST(r.last_activity_at, i.last_invoice_at) AS last_commercial_activity_at,
    'gestelit_only'::text AS contact_coverage_scope,
    false AS is_complete_contact_history,
    COALESCE(r.last_human_contact_confidence, 'missing_data'::text) AS contact_confidence,
    'היסטוריית הפניות מבוססת על דיווחי גסטליט בלבד; טרם סונכרנה היסטוריית CRM מלאה מ-BINA'::text AS coverage_note,
    GREATEST(d.directory_updated_at, r.activity_freshness_at, i.invoice_freshness_at) AS data_freshness_at
   FROM client_universe u
     LEFT JOIN directory d ON d.client_ref = u.client_ref
     LEFT JOIN sales_account_assignments a ON a.client_ref = u.client_ref AND a.valid_to IS NULL
     LEFT JOIN activity_rollup r ON r.client_ref = u.client_ref
     LEFT JOIN invoice_rollup i ON i.client_ref = u.client_ref;
CREATE VIEW gen_old.mart_sales_client_touch_history AS
 WITH directory AS (
         SELECT DISTINCT ON (rows.canonical_client_ref) rows.canonical_client_ref AS client_ref,
            rows.local_client_id,
            rows.customer_code,
            lower(TRIM(BOTH FROM rows.customer_name)) AS normalized_name,
            rows.updated_at
           FROM ( SELECT COALESCE(
                        CASE
                            WHEN d.customer_code IS NOT NULL THEN 'bina:'::text || d.customer_code::text
                            ELSE NULL::text
                        END,
                        CASE
                            WHEN d.local_client_id IS NOT NULL THEN 'local:'::text || d.local_client_id::text
                            ELSE NULL::text
                        END, d.client_ref) AS canonical_client_ref,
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
                    d.source,
                    d.sync_status,
                    d.source_filename,
                    d.source_updated_at,
                    d.imported_at,
                    d.updated_at
                   FROM mart_sales_client_directory d) rows
          ORDER BY rows.canonical_client_ref, rows.updated_at DESC NULLS LAST
        ), resolved AS (
         SELECT l.id,
            l.event_type,
            l.event_at,
            l.salesperson,
            l.customer_name,
            l.customer_code,
            l.contact_person,
            l.raw_note,
            l.ai_summary,
            l.ai_next_action,
            l.next_action_date,
            l.estimated_revenue,
            l.actual_revenue,
            l.currency,
            l.status,
            l.source,
            l.linked_bina_invoice_no,
            l.linked_bina_order_no,
            l.linked_bina_delivery_no,
            l.ai_confidence,
            l.metadata,
            l.created_at,
            l.updated_at,
            l.sales_user_id,
            l.portal_submitted_at,
            l.local_client_id,
            l.contact_occurred,
            COALESCE(matched.client_ref,
                CASE
                    WHEN l.customer_code IS NOT NULL THEN 'bina:'::text || l.customer_code::text
                    ELSE NULL::text
                END,
                CASE
                    WHEN l.local_client_id IS NOT NULL THEN 'local:'::text || l.local_client_id::text
                    ELSE NULL::text
                END, 'name:'::text || lower(TRIM(BOTH FROM l.customer_name))) AS client_ref
           FROM sales_activity_logs l
             LEFT JOIN LATERAL ( SELECT d.client_ref
                   FROM directory d
                  WHERE l.customer_code IS NOT NULL AND d.customer_code = l.customer_code OR l.local_client_id IS NOT NULL AND d.local_client_id = l.local_client_id OR l.customer_code IS NULL AND l.local_client_id IS NULL AND d.normalized_name = lower(TRIM(BOTH FROM l.customer_name)) AND 1 = (( SELECT count(*) AS count
                           FROM directory candidates
                          WHERE candidates.normalized_name = lower(TRIM(BOTH FROM l.customer_name))))
                  ORDER BY (d.customer_code = l.customer_code) DESC NULLS LAST, (d.local_client_id = l.local_client_id) DESC NULLS LAST, d.updated_at DESC NULLS LAST
                 LIMIT 1) matched ON true
        )
 SELECT r.id AS activity_id,
    r.client_ref,
    r.customer_code,
    r.local_client_id,
    r.customer_name,
    p.account_manager_sales_user_id,
    p.account_manager,
    p.ownership_source,
    p.ownership_confidence,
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
    r.contact_occurred IS TRUE OR r.contact_occurred IS NULL AND (r.event_type = ANY (ARRAY['meeting'::text, 'call'::text, 'sale'::text, 'follow_up'::text])) AS is_human_touch,
        CASE
            WHEN r.contact_occurred IS TRUE THEN 'exact'::text
            WHEN r.contact_occurred IS NULL AND (r.event_type = ANY (ARRAY['meeting'::text, 'call'::text, 'sale'::text, 'follow_up'::text])) THEN 'inferred'::text
            ELSE 'missing_data'::text
        END AS touch_confidence,
    'gestelit_only'::text AS coverage_scope,
    false AS is_complete_contact_history,
    r.created_at,
    r.updated_at
   FROM resolved r
     LEFT JOIN mart_sales_client_profile p ON p.client_ref = r.client_ref;
CREATE VIEW gen_old.mart_sales_activity_scoped AS
 SELECT h.activity_id AS id,
    h.activity_sales_user_id AS sales_user_id,
    h.event_type,
    h.event_at,
    h.activity_salesperson AS salesperson,
    h.customer_name,
    h.customer_code,
    h.local_client_id,
    h.contact_person,
    h.raw_note,
    h.ai_summary,
    h.ai_next_action,
    h.next_action_date,
    h.estimated_revenue,
    h.actual_revenue,
    h.currency,
    h.status,
    h.source,
    h.contact_occurred,
    h.is_human_touch,
    h.touch_confidence,
    l.portal_submitted_at,
    l.linked_bina_invoice_no,
    l.linked_bina_order_no,
    l.linked_bina_delivery_no,
    l.ai_confidence,
    l.metadata,
    p.customer_group,
    p.area,
    h.client_ref AS client_key,
    h.client_ref,
    h.account_manager_sales_user_id,
    h.account_manager,
    h.ownership_source,
    h.ownership_confidence,
    p.dormancy_bucket,
    h.coverage_scope,
    h.is_complete_contact_history,
    h.created_at,
    h.updated_at
   FROM mart_sales_client_touch_history h
     JOIN sales_activity_logs l ON l.id = h.activity_id
     LEFT JOIN mart_sales_client_profile p ON p.client_ref = h.client_ref;
CREATE VIEW gen_old.mart_sales_client_activity_scoped AS
 WITH activity_money AS (
         SELECT mart_sales_client_touch_history.client_ref,
            COALESCE(sum(mart_sales_client_touch_history.estimated_revenue) FILTER (WHERE mart_sales_client_touch_history.status = ANY (ARRAY['new'::text, 'open'::text, 'follow_up'::text])), 0::numeric) AS estimated_pipeline,
            COALESCE(sum(mart_sales_client_touch_history.actual_revenue) FILTER (WHERE mart_sales_client_touch_history.status = 'won'::text), 0::numeric) AS won_revenue
           FROM mart_sales_client_touch_history
          GROUP BY mart_sales_client_touch_history.client_ref
        ), invoice_money AS (
         SELECT p_1.client_ref,
            COALESCE(sum(s.total_amount), 0::numeric) AS invoice_revenue
           FROM mart_sales_client_profile p_1
             JOIN mart_bina_sales_status s ON
                CASE
                    WHEN s.customer_code IS NOT NULL THEN 'c:'::text || s.customer_code::text
                    ELSE 'n:'::text || lower(TRIM(BOTH FROM s.customer_name))
                END =
                CASE
                    WHEN p_1.customer_code IS NOT NULL THEN 'c:'::text || p_1.customer_code::text
                    ELSE 'n:'::text || lower(TRIM(BOTH FROM p_1.customer_name))
                END
          GROUP BY p_1.client_ref
        )
 SELECT p.customer_code,
    p.customer_name,
    p.current_invoice_row_count::integer AS invoice_count,
    COALESCE(i.invoice_revenue, 0::numeric) AS invoice_revenue,
    p.last_invoice_at,
    p.activity_count::integer AS activity_count,
    COALESCE(a.estimated_pipeline, 0::numeric) AS estimated_pipeline,
    p.last_activity_at,
    p.account_manager AS salesperson,
    p.customer_group,
    p.customer_status,
    p.bookkeeping_no,
    p.opened_at,
    COALESCE(p.directory_source,
        CASE
            WHEN p.activity_count > 0 THEN 'manual_activity'::text
            ELSE 'bina'::text
        END) AS name_source,
    COALESCE(i.invoice_revenue, 0::numeric) + COALESCE(a.estimated_pipeline, 0::numeric) + COALESCE(a.won_revenue, 0::numeric) + p.activity_count::numeric * 1000::numeric + p.current_invoice_row_count::numeric * 250::numeric AS combined_score,
    p.local_client_id,
    p.contact_person
   FROM mart_sales_client_profile p
     LEFT JOIN activity_money a ON a.client_ref = p.client_ref
     LEFT JOIN invoice_money i ON i.client_ref = p.client_ref;
RESET search_path;
SELECT 'gen_old views ok';
