-- Labour and attendance foundation (plan 2.4 P6/G16, C6, 4.2 adapter).
-- HR data (attendance, hourly rates, deviation results) is admin/HR only:
-- RLS on, no anon/authenticated grants, read only through admin API routes.
BEGIN;

-- 1. Attendance: one row per clock-in/out punch.
--    source app        = in-app clock-in at the worker's first action of the day (decision Q11)
--    source connecteam = pulled by the Connecteam adapter (when API access exists)
--    source csv        = clock in/out file imported by HR for the pilot
CREATE TABLE IF NOT EXISTS public.worker_attendance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  worker_id uuid NOT NULL REFERENCES public.workers(id) ON DELETE CASCADE,
  work_date date NOT NULL,
  clock_in_at timestamptz NOT NULL,
  clock_out_at timestamptz,
  source text NOT NULL CHECK (source IN ('app', 'connecteam', 'csv')),
  external_id text,
  location_ok boolean,
  import_batch text,
  note text CHECK (note IS NULL OR length(note) <= 500),
  created_by uuid REFERENCES public.sales_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT worker_attendance_out_after_in CHECK (clock_out_at IS NULL OR clock_out_at >= clock_in_at),
  CONSTRAINT worker_attendance_shift_length CHECK (clock_out_at IS NULL OR clock_out_at - clock_in_at <= interval '24 hours'),
  CONSTRAINT worker_attendance_external_needs_id CHECK (source = 'app' OR external_id IS NOT NULL),
  CONSTRAINT worker_attendance_source_external_key UNIQUE (source, external_id)
);
-- At most one in-app clock-in per worker per day: the first action wins.
CREATE UNIQUE INDEX IF NOT EXISTS worker_attendance_one_app_clock_in
  ON public.worker_attendance (worker_id, work_date) WHERE source = 'app';
CREATE INDEX IF NOT EXISTS worker_attendance_worker_day ON public.worker_attendance (worker_id, work_date);
CREATE INDEX IF NOT EXISTS worker_attendance_day ON public.worker_attendance (work_date);

-- 2. Mapping from an external HR system employee id (Connecteam / CSV) to a worker.
ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS external_hr_id text;
CREATE UNIQUE INDEX IF NOT EXISTS workers_external_hr_id_unique
  ON public.workers (external_hr_id) WHERE external_hr_id IS NOT NULL;

-- 3. Hourly rates, effective-dated. Kept off the workers table on purpose: worker
--    rows are returned to the worker app, rates must never be.
CREATE TABLE IF NOT EXISTS public.worker_hourly_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  worker_id uuid NOT NULL REFERENCES public.workers(id) ON DELETE CASCADE,
  hourly_rate numeric(10, 2) NOT NULL CHECK (hourly_rate >= 0 AND hourly_rate < 10000),
  currency text NOT NULL DEFAULT 'ILS' CHECK (currency IN ('ILS')),
  effective_from date NOT NULL,
  created_by uuid REFERENCES public.sales_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT worker_hourly_rates_one_per_day UNIQUE (worker_id, effective_from)
);

-- 4. Thresholds the client decides (C6), not constants.
CREATE TABLE IF NOT EXISTS public.hr_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  deviation_ignore_pct numeric(5, 2) NOT NULL DEFAULT 10 CHECK (deviation_ignore_pct >= 0 AND deviation_ignore_pct <= 100),
  deviation_alert_pct numeric(5, 2) NOT NULL DEFAULT 50 CHECK (deviation_alert_pct >= 0 AND deviation_alert_pct <= 100),
  low_output_pct numeric(5, 2) NOT NULL DEFAULT 80 CHECK (low_output_pct > 0 AND low_output_pct <= 200),
  updated_by uuid REFERENCES public.sales_users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hr_settings_ignore_below_alert CHECK (deviation_ignore_pct <= deviation_alert_pct)
);
INSERT INTO public.hr_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

-- 5. Daily gross-vs-app reconciliation result; also de-duplicates alerts.
CREATE TABLE IF NOT EXISTS public.attendance_reconciliations (
  worker_id uuid NOT NULL REFERENCES public.workers(id) ON DELETE CASCADE,
  work_date date NOT NULL,
  gross_source text CHECK (gross_source IS NULL OR gross_source IN ('app', 'connecteam', 'csv')),
  gross_seconds integer,
  station_seconds integer NOT NULL DEFAULT 0,
  production_seconds integer NOT NULL DEFAULT 0,
  deviation_pct numeric(6, 2),
  status text NOT NULL CHECK (status IN ('ok', 'watch', 'alert', 'no_clock')),
  ignore_pct numeric(5, 2) NOT NULL,
  alert_pct numeric(5, 2) NOT NULL,
  notified_at timestamptz,
  reconciled_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (worker_id, work_date)
);
CREATE INDEX IF NOT EXISTS attendance_reconciliations_day ON public.attendance_reconciliations (work_date, status);

-- 6. Rated machine speed per station (G16). NULL = not yet supplied (C12).
ALTER TABLE public.stations ADD COLUMN IF NOT EXISTS rated_units_per_hour numeric(10, 2)
  CHECK (rated_units_per_hour IS NULL OR rated_units_per_hour > 0);

-- 7. Record the in-app clock-in once per Israel calendar day; later calls keep the first.
CREATE OR REPLACE FUNCTION public.record_worker_clock_in(p_worker_id uuid, p_at timestamptz DEFAULT now())
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_day date := (p_at AT TIME ZONE 'Asia/Jerusalem')::date;
  v_clock_in timestamptz;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.workers WHERE id = p_worker_id AND is_active) THEN
    RAISE EXCEPTION 'WORKER_NOT_ACTIVE';
  END IF;
  INSERT INTO public.worker_attendance (worker_id, work_date, clock_in_at, source)
  VALUES (p_worker_id, v_day, p_at, 'app')
  ON CONFLICT (worker_id, work_date) WHERE source = 'app' DO NOTHING;
  SELECT clock_in_at INTO v_clock_in FROM public.worker_attendance
   WHERE worker_id = p_worker_id AND work_date = v_day AND source = 'app';
  RETURN v_clock_in;
END; $$;

ALTER TABLE public.worker_attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.worker_hourly_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hr_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_reconciliations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.worker_attendance, public.worker_hourly_rates, public.hr_settings, public.attendance_reconciliations FROM anon, authenticated;
GRANT ALL ON public.worker_attendance, public.worker_hourly_rates, public.hr_settings, public.attendance_reconciliations TO service_role;
CREATE POLICY "service manages attendance" ON public.worker_attendance FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "service manages hourly rates" ON public.worker_hourly_rates FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "service manages hr settings" ON public.hr_settings FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "service manages reconciliations" ON public.attendance_reconciliations FOR ALL TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON FUNCTION public.record_worker_clock_in(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_worker_clock_in(uuid, timestamptz) TO service_role;

COMMENT ON TABLE public.worker_attendance IS 'HR-sensitive clock in/out punches (app, connecteam, csv). Admin/HR only; never exposed to AI tools.';
COMMENT ON TABLE public.worker_hourly_rates IS 'HR-sensitive hourly rates. Admin/HR only; never exposed to AI tools or non-admin users.';
COMMENT ON COLUMN public.stations.rated_units_per_hour IS 'Rated machine speed in good units per hour (G16); labour comparisons use a percentage of it.';
COMMIT;
