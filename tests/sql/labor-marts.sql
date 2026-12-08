-- SQL integration test for the labour marts (plan 2.4 acceptance).
-- Runs inside a transaction and rolls back. Usage (local throwaway DB only, never production):
--   docker --context colima exec -i -e PGPASSWORD=postgres gestelit-migcheck-db \
--     psql -U supabase_admin -h localhost -d <db> -v ON_ERROR_STOP=1 < tests/sql/labor-marts.sql
-- Seeded day (Asia/Jerusalem, 10 Dec 2026): first tap 07:00, session 07:02-08:27,
--   07:02-07:04 stoppage (initial stop), 07:04-07:50 production (500 good),
--   07:50-08:05 setup, 08:05-08:12 stoppage, 08:12-08:27 production (200 good).
-- Hand calculation: gross 87 min, station 85, production 61, setup 15, stoppage 9,
--   idle 2, first production delay 4 min.
BEGIN;
DO $$
DECLARE
  v_worker uuid; v_station uuid; v_job uuid; v_item uuid; v_session uuid;
  v_prod uuid; v_setup uuid; v_stop uuid; r record; j record;
  d date := '2026-12-10';
  t timestamptz := '2026-12-10 07:00:00 Asia/Jerusalem';
BEGIN
  INSERT INTO workers (worker_code, full_name) VALUES ('T-LAB-1', 'עובד בדיקה') RETURNING id INTO v_worker;
  INSERT INTO stations (name, code, station_type, rated_units_per_hour) VALUES ('כריכה בדיקה', 'T-LAB-ST', 'binding', 1000) RETURNING id INTO v_station;
  INSERT INTO jobs (job_number, customer_name) VALUES ('T-LAB-JOB', 'לקוח בדיקה') RETURNING id INTO v_job;
  INSERT INTO status_definitions (scope, label_he, machine_state) VALUES ('global', 'ייצור בדיקה', 'production') RETURNING id INTO v_prod;
  INSERT INTO status_definitions (scope, label_he, machine_state) VALUES ('global', 'הכנה בדיקה', 'setup') RETURNING id INTO v_setup;
  INSERT INTO status_definitions (scope, label_he, machine_state) VALUES ('global', 'עצירה בדיקה', 'stoppage') RETURNING id INTO v_stop;

  PERFORM record_worker_clock_in(v_worker, t);
  -- a later action the same day must not move the clock-in
  PERFORM record_worker_clock_in(v_worker, t + interval '3 hours');

  INSERT INTO sessions (worker_id, station_id, job_id, status, current_status_id, started_at, ended_at, last_seen_at)
  VALUES (v_worker, v_station, v_job, 'completed', v_prod, t + interval '2 min', t + interval '87 min', t + interval '87 min')
  RETURNING id INTO v_session;
  INSERT INTO status_events (session_id, status_definition_id, started_at, ended_at, quantity_good) VALUES
    (v_session, v_stop,  t + interval '2 min',  t + interval '4 min', 0),
    (v_session, v_prod,  t + interval '4 min',  t + interval '50 min', 500),
    (v_session, v_setup, t + interval '50 min', t + interval '65 min', 0),
    (v_session, v_stop,  t + interval '65 min', t + interval '72 min', 0),
    (v_session, v_prod,  t + interval '72 min', NULL, 200); -- open event clipped to session end

  SELECT * INTO r FROM mart_worker_day WHERE worker_id = v_worker AND work_date = d;
  IF r.gross_source <> 'app' THEN RAISE EXCEPTION 'gross_source %', r.gross_source; END IF;
  IF r.gross_seconds <> 87*60 THEN RAISE EXCEPTION 'gross % <> 87 min', r.gross_seconds; END IF;
  IF r.station_seconds <> 85*60 THEN RAISE EXCEPTION 'station % <> 85 min', r.station_seconds; END IF;
  IF r.production_seconds <> 61*60 THEN RAISE EXCEPTION 'production % <> 61 min', r.production_seconds; END IF;
  IF r.setup_seconds <> 15*60 THEN RAISE EXCEPTION 'setup % <> 15 min', r.setup_seconds; END IF;
  IF r.stoppage_seconds <> 9*60 THEN RAISE EXCEPTION 'stoppage % <> 9 min', r.stoppage_seconds; END IF;
  IF r.idle_seconds <> 2*60 THEN RAISE EXCEPTION 'idle % <> 2 min', r.idle_seconds; END IF;
  IF r.first_production_delay_seconds <> 4*60 THEN RAISE EXCEPTION 'delay % <> 4 min', r.first_production_delay_seconds; END IF;
  IF r.good_units <> 700 THEN RAISE EXCEPTION 'good %', r.good_units; END IF;

  -- per-PKA hours equal the sum of its sessions
  SELECT sum(total_seconds) AS total, sum(production_seconds) AS prod, sum(good_units) AS good
    INTO j FROM mart_job_labor WHERE job_id = v_job;
  IF j.total <> 85*60 OR j.prod <> 61*60 OR j.good <> 700 THEN RAISE EXCEPTION 'job labor % % %', j.total, j.prod, j.good; END IF;

  -- reasons ranked by time: setup 15 min first, stoppage 9 min (2 events)
  SELECT * INTO j FROM mart_labor_reasons WHERE worker_id = v_worker ORDER BY seconds DESC LIMIT 1;
  IF j.status_label <> 'הכנה בדיקה' OR j.seconds <> 900 THEN RAISE EXCEPTION 'top reason % %', j.status_label, j.seconds; END IF;

  -- an external punch (CSV) takes precedence over the app clock-in for gross
  INSERT INTO worker_attendance (worker_id, work_date, clock_in_at, clock_out_at, source, external_id)
  VALUES (v_worker, d, t - interval '10 min', t + interval '100 min', 'csv', 'csv:T-LAB-1:2026-12-10:06:50');
  SELECT * INTO r FROM mart_worker_day WHERE worker_id = v_worker AND work_date = d;
  IF r.gross_source <> 'csv' OR r.gross_seconds <> 110*60 OR r.first_production_delay_seconds <> 14*60 THEN
    RAISE EXCEPTION 'csv gross % % %', r.gross_source, r.gross_seconds, r.first_production_delay_seconds;
  END IF;

  -- The range functions (review fix 20261210202000) return exactly the views' rows.
  IF EXISTS (
    (SELECT * FROM labor_worker_days(d, d) WHERE worker_id = v_worker
     EXCEPT SELECT * FROM mart_worker_day WHERE worker_id = v_worker AND work_date = d)
    UNION ALL
    (SELECT * FROM mart_worker_day WHERE worker_id = v_worker AND work_date = d
     EXCEPT SELECT * FROM labor_worker_days(d, d) WHERE worker_id = v_worker)
  ) THEN RAISE EXCEPTION 'labor_worker_days differs from mart_worker_day'; END IF;
  IF EXISTS (
    (SELECT * FROM labor_job_rows(d, d) WHERE job_id = v_job EXCEPT SELECT * FROM mart_job_labor WHERE job_id = v_job)
    UNION ALL
    (SELECT * FROM mart_job_labor WHERE job_id = v_job EXCEPT SELECT * FROM labor_job_rows(d, d) WHERE job_id = v_job)
  ) THEN RAISE EXCEPTION 'labor_job_rows differs from mart_job_labor'; END IF;
  IF EXISTS (
    (SELECT * FROM labor_reason_rows(d, d) WHERE worker_id = v_worker EXCEPT SELECT * FROM mart_labor_reasons WHERE worker_id = v_worker)
    UNION ALL
    (SELECT * FROM mart_labor_reasons WHERE worker_id = v_worker EXCEPT SELECT * FROM labor_reason_rows(d, d) WHERE worker_id = v_worker)
  ) THEN RAISE EXCEPTION 'labor_reason_rows differs from mart_labor_reasons'; END IF;
  -- A range that excludes the day returns nothing for it.
  IF EXISTS (SELECT 1 FROM labor_worker_days(d + 1, d + 3) WHERE worker_id = v_worker) THEN RAISE EXCEPTION 'range leak'; END IF;
  IF EXISTS (SELECT 1 FROM labor_job_rows(d - 3, d - 1) WHERE job_id = v_job) THEN RAISE EXCEPTION 'range leak (job)'; END IF;

  -- HR correction of the app clock-in keeps the original, the actor and the reason.
  -- Uses yesterday (Israel) so the "not in the future" rule never depends on the run date.
  DECLARE
    v_admin uuid;
    d0 date := (now() AT TIME ZONE 'Asia/Jerusalem')::date - 1;
    t0 timestamptz := ((now() AT TIME ZONE 'Asia/Jerusalem')::date - 1 + time '07:00') AT TIME ZONE 'Asia/Jerusalem';
  BEGIN
    INSERT INTO sales_users (email, full_name, password_hash, portal_role) VALUES ('hr-fixture@test.local', 'מנהלת', 'x', 'admin') RETURNING id INTO v_admin;
    PERFORM record_worker_clock_in(v_worker, t0);
    BEGIN
      PERFORM correct_app_clock_in(v_worker, d0, '06:45', v_admin, '');
      RAISE EXCEPTION 'correction without a note was accepted';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'CLOCK_IN_NOTE_REQUIRED' THEN RAISE; END IF;
    END;
    BEGIN
      PERFORM correct_app_clock_in(v_worker, (now() AT TIME ZONE 'Asia/Jerusalem')::date + 1, '06:45', v_admin, 'עתיד');
      RAISE EXCEPTION 'future clock-in was accepted';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'CLOCK_IN_IN_FUTURE' THEN RAISE; END IF;
    END;
    PERFORM correct_app_clock_in(v_worker, d0, '06:45', v_admin, 'שכח לסמן כניסה');
    SELECT * INTO j FROM worker_attendance WHERE worker_id = v_worker AND work_date = d0 AND source = 'app';
    IF j.clock_in_at <> t0 - interval '15 min' OR j.original_clock_in_at <> t0 OR j.corrected_by <> v_admin OR j.note <> 'שכח לסמן כניסה' THEN
      RAISE EXCEPTION 'correction row %', row_to_json(j);
    END IF;
    -- a second correction keeps the first recorded time
    PERFORM correct_app_clock_in(v_worker, d0, '06:50', v_admin, 'תיקון נוסף');
    SELECT * INTO j FROM worker_attendance WHERE worker_id = v_worker AND work_date = d0 AND source = 'app';
    IF j.original_clock_in_at <> t0 OR j.clock_in_at <> t0 - interval '10 min' THEN RAISE EXCEPTION 'second correction %', row_to_json(j); END IF;
    -- a later automatic clock-in the same day never overrides the correction
    PERFORM record_worker_clock_in(v_worker, t0 + interval '2 hours');
    SELECT * INTO j FROM worker_attendance WHERE worker_id = v_worker AND work_date = d0 AND source = 'app';
    IF j.clock_in_at <> t0 - interval '10 min' THEN RAISE EXCEPTION 'correction overridden %', j.clock_in_at; END IF;
  END;

  -- Deleting a worker with HR rows is refused (RESTRICT), the rows stay.
  BEGIN
    DELETE FROM workers WHERE id = v_worker;
    RAISE EXCEPTION 'worker with attendance was deleted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;

  -- anon/authenticated cannot read HR tables or marts
  IF has_table_privilege('authenticated', 'public.worker_attendance', 'SELECT')
     OR has_table_privilege('anon', 'public.worker_hourly_rates', 'SELECT')
     OR has_table_privilege('authenticated', 'public.mart_worker_day', 'SELECT') THEN
    RAISE EXCEPTION 'HR data is readable by a client role';
  END IF;
  IF has_function_privilege('anon', 'public.labor_worker_days(date, date)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.correct_app_clock_in(uuid, date, time, uuid, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'HR function is callable by a client role';
  END IF;
  RAISE NOTICE 'labor marts: all assertions passed';
END $$;
ROLLBACK;
