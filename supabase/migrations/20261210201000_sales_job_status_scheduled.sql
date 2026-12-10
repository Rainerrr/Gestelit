-- Integration review fix: mart_sales_job_status ignored jobs.release_at (added by
-- 20261210130000). A job released with a later start date is hidden from workers but
-- was shown to reps and the sales AI as 'released'. New floor_state 'scheduled'
-- (before released / in_production) and a release_at column, appended at the end so
-- CREATE OR REPLACE keeps the existing columns and grants.
BEGIN;
SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE VIEW public.mart_sales_job_status AS
WITH base AS (
  SELECT
    o.bina_id, o.work_order_id, o.customer_code, o.customer_name, o.title,
    o.received_at, o.due_at, o.status_text, o.quantity, o.customer_group, o.area,
    o.account_manager, o.account_manager_sales_user_id, o.synced_at,
    link.job_id,
    rel.release_at,
    prog.item_count,
    prog.planned_quantity,
    prog.completed_good,
    station.station_name AS floor_station,
    COALESCE(station.started, false) AS floor_started,
    delivery.delivery_no AS last_delivery_no,
    delivery.delivered_at AS last_delivery_at
  FROM public.mart_sales_bina_orders o
  -- Released job: the atomic release audit first, then a legacy job with the same number.
  LEFT JOIN LATERAL (
    SELECT COALESCE(
      (SELECT a.job_id FROM public.bina_import_audit a
         JOIN public.jobs aj ON aj.id = a.job_id
        WHERE a.bina_id = o.bina_id AND a.job_id IS NOT NULL
        ORDER BY a.created_at DESC LIMIT 1),
      (SELECT j.id FROM public.jobs j
        WHERE j.job_number = o.work_order_id::text AND NOT j.is_test)
    ) AS job_id
  ) link ON true
  LEFT JOIN LATERAL (
    SELECT j.release_at FROM public.jobs j WHERE j.id = link.job_id
  ) rel ON link.job_id IS NOT NULL
  LEFT JOIN LATERAL (
    SELECT count(*)::integer AS item_count,
           sum(i.planned_quantity)::numeric AS planned_quantity,
           sum(COALESCE(p.completed_good, 0))::numeric AS completed_good
      FROM public.job_items i
      LEFT JOIN public.job_item_progress p ON p.job_item_id = i.id
     WHERE i.job_id = link.job_id AND i.is_active
  ) prog ON link.job_id IS NOT NULL
  -- Current station: an open worker session, else the furthest step that reported, else the first step.
  LEFT JOIN LATERAL (
    SELECT st.name AS station_name, (x.rank < 3) AS started
      FROM (
        SELECT s.station_id, 1 AS rank, extract(epoch FROM s.started_at) AS ord
          FROM public.sessions s
          JOIN public.job_items i ON i.id = s.job_item_id
         WHERE i.job_id = link.job_id AND s.status = 'active'
           AND s.ended_at IS NULL AND s.forced_closed_at IS NULL
        UNION ALL
        SELECT js.station_id, 2, js.position
          FROM public.job_item_steps js
          JOIN public.job_items i ON i.id = js.job_item_id AND i.is_active
          JOIN public.wip_balances w ON w.job_item_step_id = js.id
         WHERE i.job_id = link.job_id AND (w.good_reported + w.scrap_reported) > 0
        UNION ALL
        SELECT js.station_id, 3, -js.position
          FROM public.job_item_steps js
          JOIN public.job_items i ON i.id = js.job_item_id AND i.is_active
         WHERE i.job_id = link.job_id
      ) x
      JOIN public.stations st ON st.id = x.station_id
     ORDER BY x.rank, x.ord DESC
     LIMIT 1
  ) station ON link.job_id IS NOT NULL
  LEFT JOIN LATERAL (
    SELECT d.delivery_no, COALESCE(d.sent_at, d.delivery_at) AS delivered_at
      FROM public.bina_projection_deliveries d
     WHERE d.work_order_id = o.work_order_id
     ORDER BY d.delivery_at DESC NULLS LAST
     LIMIT 1
  ) delivery ON o.work_order_id IS NOT NULL
), staged AS (
  SELECT b.*,
    CASE
      WHEN COALESCE(b.status_text, '') ~* '(בוטל|בוטלה|cancel)' THEN 'cancelled'
      WHEN COALESCE(b.status_text, '') ~* '(נשלח|נשלחה|shipped|sent)' THEN 'shipped'
      -- Released with a later start date: workers do not see it yet (P3).
      WHEN b.job_id IS NOT NULL AND NOT public.job_is_released(b.release_at) THEN 'scheduled'
      WHEN b.job_id IS NOT NULL AND COALESCE(b.planned_quantity, 0) > 0
           AND COALESCE(b.completed_good, 0) >= b.planned_quantity THEN 'completed'
      WHEN b.job_id IS NOT NULL AND b.floor_started THEN 'in_production'
      WHEN b.last_delivery_no IS NOT NULL THEN 'shipped'
      WHEN b.job_id IS NOT NULL THEN 'released'
      ELSE 'not_released'
    END AS floor_state,
    (b.due_at AT TIME ZONE 'Asia/Jerusalem')::date AS due_date,
    (now() AT TIME ZONE 'Asia/Jerusalem')::date AS today_local
  FROM base b
)
SELECT
  s.bina_id, s.work_order_id, s.customer_code, s.customer_name, s.title,
  s.received_at, s.due_at, s.due_date, s.status_text, s.quantity,
  s.customer_group, s.area, s.account_manager, s.account_manager_sales_user_id, s.synced_at,
  s.job_id AS gestelit_job_id,
  s.floor_state,
  s.floor_station,
  s.planned_quantity,
  s.completed_good,
  s.last_delivery_no,
  s.last_delivery_at,
  open_flag.is_open,
  (open_flag.is_open AND s.due_date IS NOT NULL AND s.due_date < s.today_local) AS is_late,
  (open_flag.is_open AND s.due_date IS NOT NULL AND s.due_date = s.today_local) AS is_due_today,
  s.release_at
FROM staged s
CROSS JOIN LATERAL (
  SELECT (s.floor_state NOT IN ('shipped', 'cancelled')
    AND COALESCE(s.status_text, '') !~* '(נשלח|נשלחה|בוטל|בוטלה|הושלם|הושלמה|סגור|סגורה|shipped|sent|complete|cancel)') AS is_open
) open_flag;

REVOKE ALL ON public.mart_sales_job_status FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.mart_sales_job_status TO service_role;
COMMENT ON VIEW public.mart_sales_job_status IS
  'Sales job lookup: BINA production orders of assigned customers with floor state (not_released/scheduled/released/in_production/completed/shipped/cancelled), release date, current station, good vs planned and due flags. Scope by account_manager_sales_user_id in every caller.';
COMMIT;
NOTIFY pgrst, 'reload schema';
