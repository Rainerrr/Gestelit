-- 9 Dec 2026 meeting, B2: match BINA's "קשרי לקוחות" screen.
--  * event_type 'email' (מייל) and a free-text contact_reason (סיבה) on sales_activity_logs.
--  * mart_sales_touch_sequence numbers every logged touch per customer and type in date order, so the UI can
--    label rows "שיחה 3" / "פגישה 1". Customer key: BINA code, else local client id, else the logged name.
--    Numbering covers Gestelit entries only until BINA's CRM history is synced (C2); before that every
--    customer starts at 1 from the Gestelit rollout.
--  * mart_sales_monthly_contact: did the customer get a human contact in the current Israel calendar month,
--    on top of the dormancy mart (same last_human_contact_at). TypeScript twin: lib/sales/monthly-contact.ts.
-- Idempotent: ADD COLUMN IF NOT EXISTS, DROP CONSTRAINT IF EXISTS before ADD, CREATE OR REPLACE VIEW.
BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER TABLE public.sales_activity_logs ADD COLUMN IF NOT EXISTS contact_reason text;
ALTER TABLE public.sales_activity_logs DROP CONSTRAINT IF EXISTS sales_activity_logs_contact_reason_length;
ALTER TABLE public.sales_activity_logs
  ADD CONSTRAINT sales_activity_logs_contact_reason_length
  CHECK (contact_reason IS NULL OR char_length(contact_reason) <= 200);
COMMENT ON COLUMN public.sales_activity_logs.contact_reason IS 'סיבה: free-text reason for the contact, as in BINA קשרי לקוחות (max 200).';

-- Drop every CHECK on event_type (the inline one is auto-named sales_activity_logs_event_type_check, but do not
-- rely on the name), then add the one list.
DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.sales_activity_logs'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%event_type%'
  LOOP
    EXECUTE format('ALTER TABLE public.sales_activity_logs DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE public.sales_activity_logs
  ADD CONSTRAINT sales_activity_logs_event_type_check
  CHECK (event_type IN ('sale', 'meeting', 'call', 'lead', 'follow_up', 'email'));

CREATE OR REPLACE VIEW public.mart_sales_touch_sequence WITH (security_invoker = true) AS
WITH keyed AS (
  SELECT
    l.id,
    COALESCE(
      'bina:' || l.customer_code::text,
      'local:' || l.local_client_id::text,
      'name:' || lower(trim(l.customer_name))
    ) AS client_key,
    l.customer_code,
    l.local_client_id,
    l.sales_user_id,
    l.event_type,
    l.event_at,
    l.created_at
  FROM public.sales_activity_logs l
)
SELECT
  k.id AS activity_id,
  k.client_key,
  k.customer_code,
  k.local_client_id,
  k.sales_user_id,
  k.event_type,
  k.event_at,
  row_number() OVER w AS touch_no,
  count(*) OVER (PARTITION BY k.client_key, k.event_type) AS touch_count,
  (CASE k.event_type
     WHEN 'call' THEN 'שיחה'
     WHEN 'meeting' THEN 'פגישה'
     WHEN 'email' THEN 'מייל'
     WHEN 'sale' THEN 'מכירה'
     WHEN 'lead' THEN 'ליד'
     WHEN 'follow_up' THEN 'פולואפ'
     ELSE k.event_type
   END) || ' ' || (row_number() OVER w)::text AS touch_label
FROM keyed k
WINDOW w AS (PARTITION BY k.client_key, k.event_type ORDER BY k.event_at, k.created_at, k.id);

COMMENT ON VIEW public.mart_sales_touch_sequence IS 'Touch number per customer and event type in date order ("שיחה 3"). Gestelit entries only until BINA CRM history is synced.';

CREATE OR REPLACE VIEW public.mart_sales_monthly_contact WITH (security_invoker = true) AS
WITH month AS (
  SELECT date_trunc('month', now() AT TIME ZONE 'Asia/Jerusalem')::date AS month_start
)
SELECT
  d.client_ref,
  d.local_client_id,
  d.customer_code,
  d.customer_name,
  d.customer_group,
  d.account_manager,
  d.account_manager_sales_user_id,
  d.last_human_contact_at,
  d.days_since_last_human_contact,
  d.dormancy_bucket,
  m.month_start,
  COALESCE(d.last_human_contact_at >= (m.month_start::timestamp AT TIME ZONE 'Asia/Jerusalem'), false) AS contacted_this_month
FROM public.mart_sales_client_dormancy d
CROSS JOIN month m;

COMMENT ON VIEW public.mart_sales_monthly_contact IS 'Per customer: human contact logged in Gestelit during the current Israel calendar month (BINA monthly-contact rule).';

REVOKE ALL ON public.mart_sales_touch_sequence, public.mart_sales_monthly_contact FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.mart_sales_touch_sequence, public.mart_sales_monthly_contact TO service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';
