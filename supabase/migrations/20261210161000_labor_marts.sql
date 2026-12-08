-- Gross vs net labour marts (plan 2.4 P6/G16).
-- Day boundary: Asia/Jerusalem calendar date of the session start / clock-in.
-- Status time is clipped to its session, the same rule the history screen uses
-- (event end = min(explicit end, session end)); an open session ends at its last heartbeat.
-- No hourly rates here: cost is computed only in the admin/HR API layer.
BEGIN;

CREATE OR REPLACE VIEW public.mart_labor_segments WITH (security_invoker = true) AS
SELECT
  se.id AS status_event_id,
  s.id AS session_id,
  s.worker_id,
  s.station_id,
  (s.started_at AT TIME ZONE 'Asia/Jerusalem')::date AS work_date,
  COALESCE(ji.job_id, s.job_id) AS job_id,
  COALESCE(se.job_item_id, s.job_item_id) AS job_item_id,
  se.status_definition_id,
  sd.machine_state,
  sd.label_he AS status_label,
  b.seg_start AS segment_start,
  b.seg_end AS segment_end,
  GREATEST(0, floor(EXTRACT(EPOCH FROM (b.seg_end - b.seg_start))))::integer AS seconds,
  COALESCE(se.quantity_good, 0) AS good_units,
  COALESCE(se.quantity_scrap, 0) AS scrap_units
FROM public.status_events se
JOIN public.sessions s ON s.id = se.session_id
JOIN public.status_definitions sd ON sd.id = se.status_definition_id
CROSS JOIN LATERAL (
  SELECT COALESCE(s.ended_at, s.forced_closed_at, GREATEST(s.last_seen_at, s.started_at)) AS session_end
) e
CROSS JOIN LATERAL (
  SELECT GREATEST(se.started_at, s.started_at) AS seg_start,
         LEAST(COALESCE(se.ended_at, e.session_end), e.session_end) AS seg_end
) b
LEFT JOIN public.job_items ji ON ji.id = COALESCE(se.job_item_id, s.job_item_id)
WHERE s.worker_id IS NOT NULL;

CREATE OR REPLACE VIEW public.mart_worker_day WITH (security_invoker = true) AS
WITH sess AS (
  SELECT
    s.worker_id,
    (s.started_at AT TIME ZONE 'Asia/Jerusalem')::date AS work_date,
    count(*)::integer AS session_count,
    sum(GREATEST(0, floor(EXTRACT(EPOCH FROM (e.session_end - s.started_at)))))::integer AS station_seconds,
    min(s.started_at) AS first_session_at,
    max(e.session_end) AS last_activity_at
  FROM public.sessions s
  CROSS JOIN LATERAL (
    SELECT COALESCE(s.ended_at, s.forced_closed_at, GREATEST(s.last_seen_at, s.started_at)) AS session_end
  ) e
  WHERE s.worker_id IS NOT NULL
  GROUP BY 1, 2
), seg AS (
  SELECT
    worker_id,
    work_date,
    COALESCE(sum(seconds) FILTER (WHERE machine_state = 'production'), 0)::integer AS production_seconds,
    COALESCE(sum(seconds) FILTER (WHERE machine_state = 'setup'), 0)::integer AS setup_seconds,
    COALESCE(sum(seconds) FILTER (WHERE machine_state = 'stoppage'), 0)::integer AS stoppage_seconds,
    min(segment_start) FILTER (WHERE machine_state = 'production' AND seconds > 0) AS first_production_at,
    COALESCE(sum(good_units), 0)::integer AS good_units,
    COALESCE(sum(scrap_units), 0)::integer AS scrap_units
  FROM public.mart_labor_segments
  GROUP BY 1, 2
), ext_pref AS (
  SELECT worker_id, work_date,
         CASE WHEN bool_or(source = 'connecteam') THEN 'connecteam' ELSE 'csv' END AS source
  FROM public.worker_attendance
  WHERE source <> 'app'
  GROUP BY 1, 2
), ext AS (
  SELECT
    a.worker_id,
    a.work_date,
    p.source,
    min(a.clock_in_at) AS clock_in_at,
    max(a.clock_out_at) AS clock_out_at,
    bool_or(a.clock_out_at IS NULL) AS has_open_punch,
    COALESCE(sum(floor(EXTRACT(EPOCH FROM (a.clock_out_at - a.clock_in_at)))) FILTER (WHERE a.clock_out_at IS NOT NULL), 0)::integer AS punched_seconds
  FROM public.worker_attendance a
  JOIN ext_pref p ON p.worker_id = a.worker_id AND p.work_date = a.work_date AND p.source = a.source
  GROUP BY 1, 2, 3
), app AS (
  SELECT worker_id, work_date, clock_in_at, clock_out_at
  FROM public.worker_attendance
  WHERE source = 'app'
), days AS (
  SELECT worker_id, work_date FROM sess
  UNION SELECT worker_id, work_date FROM ext
  UNION SELECT worker_id, work_date FROM app
), joined AS (
  SELECT
    d.worker_id,
    d.work_date,
    ext.source AS ext_source,
    ext.clock_in_at AS ext_in,
    ext.clock_out_at AS ext_out,
    ext.has_open_punch,
    ext.punched_seconds,
    app.clock_in_at AS app_in,
    COALESCE(app.clock_out_at, sess.last_activity_at) AS app_out,
    sess.session_count,
    sess.station_seconds,
    sess.first_session_at,
    sess.last_activity_at,
    seg.production_seconds,
    seg.setup_seconds,
    seg.stoppage_seconds,
    seg.first_production_at,
    seg.good_units,
    seg.scrap_units
  FROM days d
  LEFT JOIN sess ON sess.worker_id = d.worker_id AND sess.work_date = d.work_date
  LEFT JOIN seg ON seg.worker_id = d.worker_id AND seg.work_date = d.work_date
  LEFT JOIN ext ON ext.worker_id = d.worker_id AND ext.work_date = d.work_date
  LEFT JOIN app ON app.worker_id = d.worker_id AND app.work_date = d.work_date
), gross AS (
  SELECT
    j.*,
    COALESCE(j.ext_in, j.app_in) AS clock_in_at,
    CASE WHEN j.ext_source IS NOT NULL THEN j.ext_out ELSE j.app_out END AS clock_out_at,
    CASE WHEN j.ext_source IS NOT NULL THEN j.ext_source WHEN j.app_in IS NOT NULL THEN 'app' END AS gross_source,
    CASE
      WHEN j.ext_source IS NOT NULL THEN CASE WHEN j.has_open_punch THEN NULL ELSE j.punched_seconds END
      WHEN j.app_in IS NOT NULL AND j.app_out >= j.app_in THEN floor(EXTRACT(EPOCH FROM (j.app_out - j.app_in)))::integer
    END AS gross_seconds
  FROM joined j
)
SELECT
  g.worker_id,
  g.work_date,
  w.full_name AS worker_name,
  w.worker_code,
  w.department,
  g.clock_in_at,
  g.clock_out_at,
  g.gross_source,
  g.gross_seconds,
  g.app_in AS app_clock_in_at,
  COALESCE(g.session_count, 0) AS session_count,
  COALESCE(g.station_seconds, 0) AS station_seconds,
  COALESCE(g.production_seconds, 0) AS production_seconds,
  COALESCE(g.setup_seconds, 0) AS setup_seconds,
  COALESCE(g.stoppage_seconds, 0) AS stoppage_seconds,
  CASE WHEN g.gross_seconds IS NOT NULL THEN GREATEST(0, g.gross_seconds - COALESCE(g.station_seconds, 0)) END AS idle_seconds,
  g.first_session_at,
  g.first_production_at,
  CASE WHEN g.clock_in_at IS NOT NULL AND g.first_production_at IS NOT NULL
       THEN GREATEST(0, floor(EXTRACT(EPOCH FROM (g.first_production_at - g.clock_in_at))))::integer END AS first_production_delay_seconds,
  COALESCE(g.good_units, 0) AS good_units,
  COALESCE(g.scrap_units, 0) AS scrap_units
FROM gross g
JOIN public.workers w ON w.id = g.worker_id;

CREATE OR REPLACE VIEW public.mart_job_labor WITH (security_invoker = true) AS
SELECT
  seg.work_date,
  seg.job_id,
  j.job_number,
  j.customer_name,
  COALESCE(j.is_test, false) AS is_test_job,
  seg.station_id,
  st.name AS station_name,
  st.rated_units_per_hour,
  seg.worker_id,
  w.full_name AS worker_name,
  w.worker_code,
  count(DISTINCT seg.session_id)::integer AS session_count,
  sum(seg.seconds)::integer AS total_seconds,
  COALESCE(sum(seg.seconds) FILTER (WHERE seg.machine_state = 'production'), 0)::integer AS production_seconds,
  COALESCE(sum(seg.seconds) FILTER (WHERE seg.machine_state = 'setup'), 0)::integer AS setup_seconds,
  COALESCE(sum(seg.seconds) FILTER (WHERE seg.machine_state = 'stoppage'), 0)::integer AS stoppage_seconds,
  sum(seg.good_units)::integer AS good_units,
  sum(seg.scrap_units)::integer AS scrap_units
FROM public.mart_labor_segments seg
JOIN public.jobs j ON j.id = seg.job_id
JOIN public.workers w ON w.id = seg.worker_id
LEFT JOIN public.stations st ON st.id = seg.station_id
GROUP BY seg.work_date, seg.job_id, j.job_number, j.customer_name, j.is_test, seg.station_id, st.name,
         st.rated_units_per_hour, seg.worker_id, w.full_name, w.worker_code;

-- Setup and stoppage time ranked by reason (status) for the labour report.
CREATE OR REPLACE VIEW public.mart_labor_reasons WITH (security_invoker = true) AS
SELECT
  work_date,
  worker_id,
  station_id,
  job_id,
  machine_state,
  status_definition_id,
  status_label,
  count(*)::integer AS event_count,
  sum(seconds)::integer AS seconds
FROM public.mart_labor_segments
WHERE machine_state IN ('setup', 'stoppage')
GROUP BY work_date, worker_id, station_id, job_id, machine_state, status_definition_id, status_label;

REVOKE ALL ON public.mart_labor_segments, public.mart_worker_day, public.mart_job_labor, public.mart_labor_reasons FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.mart_labor_segments, public.mart_worker_day, public.mart_job_labor, public.mart_labor_reasons TO service_role;

COMMENT ON VIEW public.mart_worker_day IS 'Per worker per Israel day: gross (connecteam > csv > app clock-in), time in station, production/setup/stoppage, first production delay. HR-sensitive; admin/HR only.';
COMMENT ON VIEW public.mart_job_labor IS 'Per day, job, station and worker: hours by machine state and units. No rates.';
COMMIT;
