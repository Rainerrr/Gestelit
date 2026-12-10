-- Admin home dashboard (owner feedback 10 Dec 2026: "a real dashboard, not only היום והשבוע").
-- One RPC returns every figure, series and list of /admin in ONE round trip (the DB is in Mumbai, the app in
-- Frankfurt: ~150 ms per call). It reads only stored tables and the materialized procurement mart, never the
-- slow BINA views, and repeats their rules where the dashboard must agree with a drill-down page:
--   * customer debt = mart_bina_finance_transactions' customer_invoice rules (open unless paid_flag is 1/true, the
--     whole total is open, years outside 2000–2035 are "suspicious" and kept out, aging by due_at vs now()),
--     so the aging buckets equal חשבוניות פתוחות (/purchasing/finance);
--   * "to release" = mart_bina_incoming_work_orders (received since 1.11.2024, not closed, no Gestelit job);
--   * closed work orders = the same Hebrew/English status words as that view.
-- Periods are Israel calendar days, inclusive. The caller passes the previous period (same length) so the
-- comparison rule lives in one place (lib/data/admin-dashboard-period.ts).
-- Idempotent: CREATE OR REPLACE; service_role only.
BEGIN;
SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.get_admin_dashboard(
  p_from date,
  p_to date,
  p_prev_from date,
  p_prev_to date
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'public', 'pg_catalog'
SET statement_timeout TO '20s'
AS $function$
DECLARE
  tz constant text := 'Asia/Jerusalem';
  closed_re constant text := '(נשלח|נשלחה|בוטל|בוטלה|הושלם|הושלמה|סגור|סגורה|shipped|sent|complete|cancel)';
  v_now timestamptz := now();
  v_today date := (now() AT TIME ZONE 'Asia/Jerusalem')::date;
  lo timestamptz := (p_from::timestamp AT TIME ZONE 'Asia/Jerusalem');
  hi timestamptz := ((p_to + 1)::timestamp AT TIME ZONE 'Asia/Jerusalem');
  plo timestamptz := (p_prev_from::timestamp AT TIME ZONE 'Asia/Jerusalem');
  phi timestamptz := ((p_prev_to + 1)::timestamp AT TIME ZONE 'Asia/Jerusalem');
  -- 25 calendar months ending with the month of p_to: the last 12 + the same 12 a year earlier + one more, so
  -- the last 12 COMPLETE months can be compared with the 12 before them.
  m_last date := date_trunc('month', p_to)::date;
  m_first date := (date_trunc('month', p_to) - interval '24 months')::date;
  s_lo timestamptz := ((date_trunc('month', p_to) - interval '24 months')::timestamp AT TIME ZONE 'Asia/Jerusalem');
  s_hi timestamptz := ((date_trunc('month', p_to) + interval '1 month')::timestamp AT TIME ZONE 'Asia/Jerusalem');
  today_lo timestamptz := (v_today::timestamp AT TIME ZONE 'Asia/Jerusalem');
  revenue jsonb;
  orders jsonb;
  debt jsonb;
  purchasing jsonb;
  sales jsonb;
  attention jsonb;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_prev_from IS NULL OR p_prev_to IS NULL OR p_to < p_from OR p_prev_to < p_prev_from THEN
    RAISE EXCEPTION 'ADMIN_DASHBOARD_BAD_RANGE' USING ERRCODE = '22023';
  END IF;

  /* ---------- Revenue: BINA customer invoices, before VAT, shekel invoices only ---------- */
  WITH inv AS (
    SELECT h.customer_code, NULLIF(btrim(h.customer_name), '') AS customer_name, h.invoice_at,
           COALESCE(h.subtotal, h.total_amount - COALESCE(h.vat, 0)) AS amount,
           COALESCE(NULLIF(btrim(h.currency), ''), 'ILS') AS currency
    FROM public.bina_projection_customer_invoice_headers h
    WHERE h.invoice_at >= LEAST(s_lo, plo) AND h.invoice_at < GREATEST(s_hi, hi)
  ),
  ils AS (SELECT * FROM inv WHERE currency IN ('ILS', 'NIS') AND amount IS NOT NULL),
  months AS (SELECT generate_series(m_first, m_last, interval '1 month')::date AS m),
  by_month AS (
    SELECT date_trunc('month', invoice_at AT TIME ZONE tz)::date AS m, sum(amount) AS v, count(*) AS n
    FROM ils WHERE invoice_at >= s_lo AND invoice_at < s_hi GROUP BY 1
  ),
  cur AS (SELECT * FROM ils WHERE invoice_at >= lo AND invoice_at < hi),
  top AS (
    SELECT customer_code, max(customer_name) AS customer_name, sum(amount) AS amount, count(*) AS invoices
    FROM cur GROUP BY customer_code ORDER BY sum(amount) DESC NULLS LAST LIMIT 10
  )
  SELECT jsonb_build_object(
    'current', COALESCE((SELECT round(sum(amount)) FROM cur), 0),
    'invoices', (SELECT count(*) FROM cur),
    'previous', COALESCE((SELECT round(sum(amount)) FROM ils WHERE invoice_at >= plo AND invoice_at < phi), 0),
    'prevInvoices', (SELECT count(*) FROM ils WHERE invoice_at >= plo AND invoice_at < phi),
    'otherCurrency', (SELECT count(*) FROM inv WHERE invoice_at >= lo AND invoice_at < hi AND currency NOT IN ('ILS', 'NIS')),
    'customers', (SELECT count(DISTINCT COALESCE(customer_code::text, customer_name)) FROM cur),
    'months', (SELECT jsonb_agg(jsonb_build_object('m', to_char(months.m, 'YYYY-MM'), 'v', round(COALESCE(b.v, 0)), 'n', COALESCE(b.n, 0)) ORDER BY months.m)
               FROM months LEFT JOIN by_month b USING (m)),
    'top', COALESCE((SELECT jsonb_agg(jsonb_build_object('code', customer_code, 'name', COALESCE(customer_name, 'לקוח ' || customer_code), 'amount', round(amount), 'count', invoices) ORDER BY amount DESC) FROM top), '[]'::jsonb),
    'firstAt', (SELECT min(invoice_at) FROM public.bina_projection_customer_invoice_headers WHERE invoice_at >= '2000-01-01')
  ) INTO revenue;

  /* ---------- Orders: BINA work orders (intake in the period, open load by stage now) ---------- */
  WITH wo AS (
    SELECT w.status_code, NULLIF(btrim(w.status_text), '') AS status_text, w.quantity, w.due_at, w.received_at,
           COALESCE(w.status_text, '') ~* closed_re AS closed
    FROM public.bina_projection_work_orders w
    WHERE w.bina_id NOT LIKE 'QA-%'
  ),
  months AS (SELECT generate_series(m_first, m_last, interval '1 month')::date AS m),
  by_month AS (
    SELECT date_trunc('month', received_at AT TIME ZONE tz)::date AS m, count(*) AS v
    FROM wo WHERE received_at >= s_lo AND received_at < s_hi GROUP BY 1
  ),
  open_wo AS (SELECT * FROM wo WHERE NOT closed),
  stages AS (
    SELECT status_code, max(status_text) AS status_text, count(*) AS open,
           count(*) FILTER (WHERE due_at < today_lo) AS late,
           count(*) FILTER (WHERE due_at >= today_lo AND due_at < today_lo + interval '7 days') AS due_week,
           sum(quantity) AS quantity
    FROM open_wo GROUP BY status_code
  )
  SELECT jsonb_build_object(
    'received', (SELECT count(*) FROM wo WHERE received_at >= lo AND received_at < hi),
    'prevReceived', (SELECT count(*) FROM wo WHERE received_at >= plo AND received_at < phi),
    'months', (SELECT jsonb_agg(jsonb_build_object('m', to_char(months.m, 'YYYY-MM'), 'v', COALESCE(b.v, 0)) ORDER BY months.m)
               FROM months LEFT JOIN by_month b USING (m)),
    'open', (SELECT count(*) FROM open_wo),
    'late', (SELECT count(*) FROM open_wo WHERE due_at < today_lo),
    'dueWeek', (SELECT count(*) FROM open_wo WHERE due_at >= today_lo AND due_at < today_lo + interval '7 days'),
    'stages', COALESCE((SELECT jsonb_agg(jsonb_build_object('code', status_code, 'label', status_text, 'open', open, 'late', late, 'dueWeek', due_week, 'quantity', quantity)
                          ORDER BY CASE WHEN status_code ~ '^\d+$' THEN status_code::int END NULLS LAST, status_text) FROM stages), '[]'::jsonb),
    'firstAt', (SELECT min(received_at) FROM wo WHERE received_at >= '2000-01-01')
  ) INTO orders;

  /* ---------- Customer debt (estimate): the finance view's customer_invoice rules ---------- */
  WITH docs AS (
    SELECT h.customer_code, h.customer_name, h.due_at, h.total_amount AS amount,
           CASE
             WHEN h.invoice_at IS NULL AND h.due_at IS NULL THEN 'missing'
             WHEN (h.invoice_at IS NOT NULL AND (extract(year FROM h.invoice_at) < 2000 OR extract(year FROM h.invoice_at) > 2035))
               OR (h.due_at IS NOT NULL AND (extract(year FROM h.due_at) < 2000 OR extract(year FROM h.due_at) > 2035)) THEN 'suspicious'
             ELSE 'valid'
           END AS date_quality
    FROM public.bina_projection_customer_invoice_headers h
    WHERE NOT (COALESCE(h.paid_flag, '') = ANY (ARRAY['1', 'true', 'TRUE']))
      AND h.total_amount IS NOT NULL AND h.total_amount > 0
  ),
  ok AS (
    SELECT *,
      CASE
        WHEN due_at IS NULL THEN NULL
        WHEN due_at >= v_now THEN 'current'
        WHEN due_at >= v_now - interval '30 days' THEN '1-30'
        WHEN due_at >= v_now - interval '60 days' THEN '31-60'
        WHEN due_at >= v_now - interval '90 days' THEN '61-90'
        ELSE '90+'
      END AS bucket
    FROM docs WHERE date_quality = 'valid'
  ),
  overdue_by_customer AS (
    SELECT customer_code, max(customer_name) AS customer_name, sum(amount) AS amount, count(*) AS docs,
           max(floor(extract(epoch FROM v_now - due_at) / 86400))::int AS max_days
    FROM ok WHERE bucket IN ('1-30', '31-60', '61-90', '90+')
    GROUP BY customer_code
  )
  SELECT jsonb_build_object(
    'total', COALESCE((SELECT round(sum(amount)) FROM ok), 0),
    'docs', (SELECT count(*) FROM ok),
    'customers', (SELECT count(DISTINCT COALESCE(customer_code::text, customer_name)) FROM ok),
    'overdue', COALESCE((SELECT round(sum(amount)) FROM ok WHERE bucket IN ('1-30', '31-60', '61-90', '90+')), 0),
    'overdueDocs', (SELECT count(*) FROM ok WHERE bucket IN ('1-30', '31-60', '61-90', '90+')),
    'overdueCustomers', (SELECT count(*) FROM overdue_by_customer),
    'week', COALESCE((SELECT round(sum(amount)) FROM ok WHERE due_at >= v_now AND due_at <= v_now + interval '7 days'), 0),
    'weekDocs', (SELECT count(*) FROM ok WHERE due_at >= v_now AND due_at <= v_now + interval '7 days'),
    'undated', COALESCE((SELECT round(sum(amount)) FROM ok WHERE bucket IS NULL), 0),
    'undatedDocs', (SELECT count(*) FROM ok WHERE bucket IS NULL),
    'badDates', (SELECT count(*) FROM docs WHERE date_quality <> 'valid'),
    'buckets', (SELECT jsonb_agg(jsonb_build_object('key', k.key, 'amount', COALESCE((SELECT round(sum(amount)) FROM ok WHERE bucket = k.key), 0),
                                                      'docs', (SELECT count(*) FROM ok WHERE bucket = k.key)) ORDER BY k.ord)
                FROM (VALUES ('current', 1), ('1-30', 2), ('31-60', 3), ('61-90', 4), ('90+', 5)) AS k(key, ord)),
    'topOverdue', COALESCE((SELECT jsonb_agg(jsonb_build_object('code', customer_code, 'name', COALESCE(NULLIF(btrim(customer_name), ''), 'לקוח ' || customer_code), 'amount', round(amount), 'count', docs, 'maxDays', max_days) ORDER BY amount DESC)
                            FROM (SELECT * FROM overdue_by_customer ORDER BY amount DESC LIMIT 10) t), '[]'::jsonb)
  ) INTO debt;

  /* ---------- Purchasing: supplier invoice lines (materialized mart), shekel lines ---------- */
  WITH lines AS (
    SELECT l.supplier_code, NULLIF(btrim(l.supplier_name), '') AS supplier_name, l.invoice_no, l.work_year, l.invoice_at, l.line_amount,
           upper(COALESCE(NULLIF(btrim(l.currency), ''), 'ILS')) AS currency
    FROM public.mart_procurement_invoice_lines_mat l
    WHERE l.invoice_at >= LEAST(s_lo, plo) AND l.invoice_at < GREATEST(s_hi, hi)
  ),
  ils AS (SELECT * FROM lines WHERE currency IN ('ILS', 'NIS') AND line_amount IS NOT NULL),
  months AS (SELECT generate_series(m_first, m_last, interval '1 month')::date AS m),
  by_month AS (
    SELECT date_trunc('month', invoice_at AT TIME ZONE tz)::date AS m, sum(line_amount) AS v
    FROM ils WHERE invoice_at >= s_lo AND invoice_at < s_hi GROUP BY 1
  ),
  cur AS (SELECT * FROM ils WHERE invoice_at >= lo AND invoice_at < hi),
  top AS (
    SELECT supplier_code, max(supplier_name) AS supplier_name, sum(line_amount) AS amount, count(*) AS lines,
           count(DISTINCT (invoice_no, work_year)) AS invoices
    FROM cur GROUP BY supplier_code ORDER BY sum(line_amount) DESC NULLS LAST LIMIT 10
  )
  SELECT jsonb_build_object(
    'current', COALESCE((SELECT round(sum(line_amount)) FROM cur), 0),
    'lines', (SELECT count(*) FROM cur),
    'invoices', (SELECT count(DISTINCT (supplier_code, invoice_no, work_year)) FROM cur),
    'suppliers', (SELECT count(DISTINCT supplier_code) FROM cur),
    'previous', COALESCE((SELECT round(sum(line_amount)) FROM ils WHERE invoice_at >= plo AND invoice_at < phi), 0),
    'otherCurrency', (SELECT count(*) FROM lines WHERE invoice_at >= lo AND invoice_at < hi AND currency NOT IN ('ILS', 'NIS')),
    'months', (SELECT jsonb_agg(jsonb_build_object('m', to_char(months.m, 'YYYY-MM'), 'v', round(COALESCE(b.v, 0))) ORDER BY months.m)
               FROM months LEFT JOIN by_month b USING (m)),
    'top', COALESCE((SELECT jsonb_agg(jsonb_build_object('code', supplier_code, 'name', COALESCE(supplier_name, 'ספק ' || supplier_code), 'amount', round(amount), 'count', lines, 'invoices', invoices) ORDER BY amount DESC) FROM top), '[]'::jsonb),
    'firstAt', (SELECT min(invoice_at) FROM public.mart_procurement_invoice_lines_mat WHERE invoice_at >= '2000-01-01')
  ) INTO purchasing;

  /* ---------- Sales activity: Gestelit sales log (by the rep who logged it) ---------- */
  WITH act AS (
    SELECT a.sales_user_id, NULLIF(btrim(a.salesperson), '') AS salesperson, a.event_type, a.status, a.event_at
    FROM public.sales_activity_logs a
    WHERE a.event_at >= LEAST(s_lo, plo) AND a.event_at < GREATEST(s_hi, hi)
  ),
  months AS (SELECT generate_series(m_first, m_last, interval '1 month')::date AS m),
  by_month AS (
    SELECT date_trunc('month', event_at AT TIME ZONE tz)::date AS m, count(*) AS v
    FROM act WHERE event_at >= s_lo AND event_at < s_hi GROUP BY 1
  ),
  cur AS (SELECT * FROM act WHERE event_at >= lo AND event_at < hi),
  overdue AS (
    SELECT o.sales_user_id, NULLIF(btrim(o.salesperson), '') AS salesperson
    FROM public.sales_activity_logs o
    WHERE o.status IN ('new', 'open', 'follow_up') AND o.next_action_date < v_today
  ),
  reps AS (
    SELECT COALESCE(c.sales_user_id::text, 'name:' || COALESCE(c.salesperson, '')) AS rep_key, c.sales_user_id,
           max(c.salesperson) AS salesperson, count(*) AS activities,
           count(*) FILTER (WHERE c.event_type = 'meeting') AS meetings,
           count(*) FILTER (WHERE c.event_type = 'call') AS calls,
           count(*) FILTER (WHERE c.status = 'won') AS won
    FROM cur c GROUP BY 1, 2
  ),
  overdue_reps AS (
    SELECT COALESCE(sales_user_id::text, 'name:' || COALESCE(salesperson, '')) AS rep_key, sales_user_id, max(salesperson) AS salesperson, count(*) AS overdue
    FROM overdue GROUP BY 1, 2
  ),
  merged AS (
    SELECT COALESCE(r.rep_key, o.rep_key) AS rep_key, COALESCE(r.sales_user_id, o.sales_user_id) AS sales_user_id,
           COALESCE(u.full_name, r.salesperson, o.salesperson, 'ללא נציג') AS name,
           COALESCE(r.activities, 0) AS activities, COALESCE(r.meetings, 0) AS meetings, COALESCE(r.calls, 0) AS calls,
           COALESCE(r.won, 0) AS won, COALESCE(o.overdue, 0) AS overdue
    FROM reps r FULL JOIN overdue_reps o ON o.rep_key = r.rep_key
    LEFT JOIN public.sales_users u ON u.id = COALESCE(r.sales_user_id, o.sales_user_id)
  )
  SELECT jsonb_build_object(
    'current', (SELECT count(*) FROM cur),
    'previous', (SELECT count(*) FROM act WHERE event_at >= plo AND event_at < phi),
    'meetings', (SELECT count(*) FROM cur WHERE event_type = 'meeting'),
    'won', (SELECT count(*) FROM cur WHERE status = 'won'),
    'overdueFollowUps', (SELECT count(*) FROM overdue),
    'months', (SELECT jsonb_agg(jsonb_build_object('m', to_char(months.m, 'YYYY-MM'), 'v', COALESCE(b.v, 0)) ORDER BY months.m)
               FROM months LEFT JOIN by_month b USING (m)),
    'reps', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', sales_user_id, 'name', name, 'activities', activities, 'meetings', meetings, 'calls', calls, 'won', won, 'overdue', overdue)
                        ORDER BY activities DESC, overdue DESC, name) FROM merged), '[]'::jsonb),
    'firstAt', (SELECT min(event_at) FROM public.sales_activity_logs WHERE event_at >= '2000-01-01')
  ) INTO sales;

  /* ---------- Needs attention today (counts behind the existing lists) ---------- */
  WITH item_state AS (
    SELECT i.job_id,
           bool_and(i.planned_quantity > 0 AND COALESCE(p.completed_good, 0) + COALESCE(p.completed_scrap, 0) >= i.planned_quantity) AS done
    FROM public.job_items i
    LEFT JOIN public.job_item_progress p ON p.job_item_id = i.id
    WHERE i.is_active
    GROUP BY i.job_id
  ),
  floor_jobs AS (
    SELECT j.id, j.due_date
    FROM public.jobs j
    LEFT JOIN item_state s ON s.job_id = j.id
    WHERE NOT COALESCE(j.is_test, false)
      AND (j.release_at IS NULL OR j.release_at <= v_now)
      AND NOT COALESCE(s.done, false)
  )
  SELECT jsonb_build_object(
    'openJobs', (SELECT count(*) FROM floor_jobs),
    'lateJobs', (SELECT count(*) FROM floor_jobs WHERE due_date < v_today),
    'dueTodayJobs', (SELECT count(*) FROM floor_jobs WHERE due_date = v_today),
    'toRelease', (
      SELECT count(*) FROM public.bina_projection_work_orders w
      WHERE w.received_at >= '2024-10-31 22:00:00+00' AND w.received_at <= v_now
        AND w.bina_id NOT LIKE 'QA-%'
        AND COALESCE(w.status_text, '') !~* closed_re
        AND NOT EXISTS (SELECT 1 FROM public.jobs j WHERE j.job_number = w.work_order_id::text)
    ),
    'openMalfunctions', (SELECT count(*) FROM public.reports r WHERE r.type = 'malfunction' AND r.status = 'open')
  ) INTO attention;

  RETURN jsonb_build_object(
    'asOf', v_now,
    'today', v_today,
    'range', jsonb_build_object('from', p_from, 'to', p_to, 'prevFrom', p_prev_from, 'prevTo', p_prev_to),
    'revenue', revenue,
    'orders', orders,
    'debt', debt,
    'purchasing', purchasing,
    'sales', sales,
    'attention', attention
  );
END
$function$;

REVOKE ALL ON FUNCTION public.get_admin_dashboard(date, date, date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_admin_dashboard(date, date, date, date) TO service_role;

COMMENT ON FUNCTION public.get_admin_dashboard(date, date, date, date) IS
  'Admin home dashboard (/admin): revenue, orders, customer debt (estimate), purchasing, sales activity and attention counts in one call. Service role only.';

COMMIT;
NOTIFY pgrst, 'reload schema';
