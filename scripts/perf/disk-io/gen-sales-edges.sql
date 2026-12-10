-- Sales edge cases on top of gen-volumes.sql, for the sales-feed equivalence check (local copy only, never production).
-- gen-volumes.sql gives every activity a BINA code or a local client and one shared created_at, so it never exercises
-- the name-only match, a BINA code shared by a local client, invoices without a code, BINA-client owners, or a
-- deterministic (event_at, created_at) order. This adds exactly those:
--  * created_at unique per activity (as in production, where each row is inserted on its own), so the feed's
--    ORDER BY event_at, created_at has no ties and page-by-page order can be compared strictly;
--  * owners (sales_account_assignments) for 600 BINA clients across the 12 reps, so "my_customers" has rows;
--  * local clients that carry a BINA code (newer than the BINA row and named differently, so the two views'
--    directory representatives differ), two with codes BINA does not know, and a
--    code-less local client named like BINA client 1071 (an ambiguous name; codes and active names are unique);
--  * name-only activities (no code, no local client): unique directory names, names in other case/spacing,
--    ambiguous names, names only a local client carries, unknown names; some with an owner on 'name:' refs;
--  * activities whose code is unknown, and whose local client carries a code;
--  * invoices without a customer code (unique, ambiguous and unknown names).
-- Idempotent: the rows it adds are tagged ('edge:' / 'EDGE') and removed first.
\set ON_ERROR_STOP 1
SET client_min_messages = warning;
BEGIN;
SET LOCAL session_replication_role = replica; -- no audit rows / updated_at triggers for the local data shaping

DELETE FROM public.sales_activity_logs WHERE raw_note LIKE 'edge:%';
DELETE FROM public.sales_account_assignments WHERE reason = 'edge';
DELETE FROM public.bina_projection_customer_invoice_headers WHERE bina_id LIKE 'EDGE%';
DELETE FROM public.pending_bina_clients WHERE notes = 'edge';

-- Unique created_at (keeps the generator's order: earlier n -> earlier created_at).
UPDATE public.sales_activity_logs l SET created_at = l.created_at - (x.rn * interval '1 microsecond')
FROM (SELECT id, row_number() OVER (ORDER BY event_at, id) AS rn FROM public.sales_activity_logs) x
WHERE x.id = l.id AND (SELECT count(DISTINCT created_at) FROM public.sales_activity_logs) < (SELECT count(*) FROM public.sales_activity_logs);

-- Owners for BINA clients (one active assignment per client_ref).
INSERT INTO public.sales_account_assignments(client_ref, customer_code, sales_user_id, account_manager_name, ownership_source, ownership_confidence, reason)
SELECT 'bina:' || c, c, u.id, u.full_name, 'manual', 'exact', 'edge'
FROM generate_series(1001, 1600) c
JOIN LATERAL (SELECT id, full_name FROM public.sales_users ORDER BY email LIMIT 1 OFFSET c % 12) u ON true
WHERE NOT EXISTS (SELECT 1 FROM public.sales_account_assignments a WHERE a.client_ref = 'bina:' || c AND a.valid_to IS NULL);

-- Local clients carrying BINA codes: 20 known codes (newer, other name), unknown codes 9901 and 9902, and a
-- code-less local client named like BINA client 1071.
INSERT INTO public.pending_bina_clients(bina_customer_code, customer_name, customer_group, sync_status, created_by_sales_user, notes, updated_at, salesperson)
SELECT c, 'מקומי ' || gen.heb(c), 'פרסום', (ARRAY['pending','ready','failed'])[1 + c % 3], (SELECT id FROM public.sales_users ORDER BY email LIMIT 1),
  'edge', now() + interval '1 day', 'נציג ' || c
FROM generate_series(1001, 1020) c
UNION ALL SELECT 9901, 'כפול ראשון', 'דפוס', 'pending', (SELECT id FROM public.sales_users ORDER BY email LIMIT 1), 'edge', now() - interval '2 day', NULL
UNION ALL SELECT NULL, gen.heb(1071), 'דפוס', 'ready', (SELECT id FROM public.sales_users ORDER BY email LIMIT 1), 'edge', now() - interval '1 day', 'רונית'
UNION ALL SELECT 9902, 'יחיד לא ידוע', 'דפוס', 'failed', (SELECT id FROM public.sales_users ORDER BY email LIMIT 1), 'edge', now(), NULL;

-- Activities: 1,200 edge rows spread over the two years (feed pages, ranges and owners all see them).
INSERT INTO public.sales_activity_logs(event_type, event_at, created_at, salesperson, customer_name, customer_code, local_client_id, raw_note, estimated_revenue, actual_revenue, status, sales_user_id, contact_occurred, next_action_date, metadata)
SELECT (ARRAY['sale','meeting','call','lead','follow_up','email'])[1 + n % 6],
  now() - (n % 700) * interval '1 day' - (n % 13) * interval '1 hour' - n * interval '1 second',
  now() - n * interval '1 millisecond',
  u.full_name,
  CASE k
    WHEN 0 THEN gen.heb(1001 + (n * 7) % 2300)                       -- unique BINA name, no code
    WHEN 1 THEN '  ' || upper(gen.heb(1001 + (n * 11) % 2300)) || ' ' -- same, other spacing/case
    WHEN 2 THEN 'לקוח חדש ' || gen.heb(9000 + 1 + n % 120)            -- a local client's name, no link
    WHEN 3 THEN 'מקומי ' || gen.heb(1001 + n % 20)                     -- name only the local twin carries
    WHEN 4 THEN 'שם לא מוכר ' || (n % 17)                              -- unknown name
    WHEN 5 THEN 'כפול ראשון'                                           -- name of a code-9901 local client
    WHEN 6 THEN gen.heb(1001 + n % 20)                                 -- with its code (twin exists)
    WHEN 7 THEN 'קוד לא קיים'                                          -- unknown code
    WHEN 8 THEN 'מקומי עם קוד'                                         -- local twin, its id, no code
    ELSE 'מקומי עם קוד שונה'                                           -- local twin id + another code
  END,
  CASE k WHEN 6 THEN 1001 + n % 20 WHEN 7 THEN 990000 + n % 5 WHEN 9 THEN 990100 + n % 3 ELSE NULL END,
  CASE WHEN k IN (8, 9) THEN (SELECT id FROM public.pending_bina_clients WHERE notes = 'edge' ORDER BY bina_customer_code, customer_name LIMIT 1 OFFSET n % 23) END,
  'edge: ' || n || ' ' || repeat('הערה. ', n % 5),
  CASE WHEN n % 3 = 0 THEN (n % 40) * 1000 END, CASE WHEN n % 5 = 0 THEN (n % 20) * 700 END,
  (ARRAY['new','open','follow_up','won','lost','done'])[1 + n % 6], u.id,
  CASE n % 3 WHEN 0 THEN true WHEN 1 THEN NULL ELSE false END,
  CASE WHEN n % 4 = 0 THEN (now() + (n % 60 - 30) * interval '1 day')::date END,
  CASE WHEN n % 9 = 0 THEN jsonb_build_object('quickOutcome', 'quote_sent') ELSE '{}'::jsonb END
FROM generate_series(1, 1200) n
CROSS JOIN LATERAL (SELECT n % 10 AS k) kk
JOIN LATERAL (SELECT id, full_name FROM public.sales_users ORDER BY email LIMIT 1 OFFSET n % 12) u ON true;

-- Owners on a few name-only and unknown-code refs.
INSERT INTO public.sales_account_assignments(client_ref, sales_user_id, account_manager_name, ownership_source, ownership_confidence, reason)
SELECT r, (SELECT id FROM public.sales_users ORDER BY email LIMIT 1 OFFSET 3), 'יוסי', 'manual', 'exact', 'edge'
FROM unnest(ARRAY['name:שם לא מוכר 3', 'name:כפול ראשון', 'bina:990001', 'bina:9901', 'name:' || lower(trim(gen.heb(1001 + 7)))]) r
WHERE NOT EXISTS (SELECT 1 FROM public.sales_account_assignments a WHERE a.client_ref = r AND a.valid_to IS NULL);

-- Invoices without a customer code.
INSERT INTO public.bina_projection_customer_invoice_headers(bina_id, invoice_no, work_year, customer_code, customer_name, invoice_at, total_amount, subtotal, vat, synced_at, currency)
SELECT 'EDGE' || n, 900000 + n, 2026, NULL,
  CASE n % 4 WHEN 0 THEN gen.heb(1001 + n % 2300) WHEN 1 THEN 'כפול ראשון' WHEN 2 THEN 'שם לא מוכר ' || (n % 17) ELSE ' ' || 'מקומי ' || gen.heb(1001 + n % 20) END,
  now() - (n % 400) * interval '1 day', 1000 + n * 3, 1000, 170, now(), 'ILS'
FROM generate_series(1, 300) n;
COMMIT;
ANALYZE public.sales_activity_logs, public.sales_account_assignments, public.pending_bina_clients, public.bina_projection_customer_invoice_headers;
SELECT 'edges ok', (SELECT count(*) FROM public.sales_activity_logs) AS activities,
  (SELECT count(DISTINCT (event_at, created_at)) FROM public.sales_activity_logs) AS distinct_order_keys;
