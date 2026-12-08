-- Integration review fix: HR can correct an in-app clock-in (decision Q11).
-- The in-app clock-in keeps the first action of the day and had no correction path, so
-- a wrong or forged first action fixed the worker's gross time for the day. HR (admin,
-- Q1) can now replace it, or add a missing one. Every correction is audited on the row:
-- the first recorded time is kept in original_clock_in_at, with who, when and why.
BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER TABLE public.worker_attendance
  ADD COLUMN IF NOT EXISTS original_clock_in_at timestamptz,
  ADD COLUMN IF NOT EXISTS corrected_by uuid REFERENCES public.sales_users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS corrected_at timestamptz;

CREATE OR REPLACE FUNCTION public.correct_app_clock_in(
  p_worker_id uuid,
  p_work_date date,
  p_local_time time,
  p_actor uuid,
  p_note text
)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_at timestamptz := ((p_work_date + p_local_time)::timestamp AT TIME ZONE 'Asia/Jerusalem');
  v_note text := btrim(COALESCE(p_note, ''));
  v_row public.worker_attendance%ROWTYPE;
BEGIN
  IF p_worker_id IS NULL OR p_work_date IS NULL OR p_local_time IS NULL OR p_actor IS NULL THEN
    RAISE EXCEPTION 'INVALID_CLOCK_IN';
  END IF;
  IF length(v_note) < 2 OR length(v_note) > 300 THEN
    RAISE EXCEPTION 'CLOCK_IN_NOTE_REQUIRED';
  END IF;
  IF v_at > now() THEN
    RAISE EXCEPTION 'CLOCK_IN_IN_FUTURE';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.workers WHERE id = p_worker_id) THEN
    RAISE EXCEPTION 'WORKER_NOT_FOUND';
  END IF;

  SELECT * INTO v_row FROM public.worker_attendance
   WHERE worker_id = p_worker_id AND work_date = p_work_date AND source = 'app'
   FOR UPDATE;

  IF FOUND THEN
    IF v_row.clock_out_at IS NOT NULL AND v_row.clock_out_at < v_at THEN
      RAISE EXCEPTION 'CLOCK_IN_AFTER_CLOCK_OUT';
    END IF;
    UPDATE public.worker_attendance
       SET original_clock_in_at = COALESCE(original_clock_in_at, clock_in_at),
           clock_in_at = v_at,
           corrected_by = p_actor,
           corrected_at = now(),
           note = left(v_note, 500),
           updated_at = now()
     WHERE id = v_row.id;
  ELSE
    INSERT INTO public.worker_attendance
      (worker_id, work_date, clock_in_at, source, note, created_by, corrected_by, corrected_at)
    VALUES (p_worker_id, p_work_date, v_at, 'app', left(v_note, 500), p_actor, p_actor, now());
  END IF;
  RETURN v_at;
END; $$;

REVOKE ALL ON FUNCTION public.correct_app_clock_in(uuid, date, time, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.correct_app_clock_in(uuid, date, time, uuid, text) TO service_role;

COMMENT ON COLUMN public.worker_attendance.original_clock_in_at IS 'First recorded in-app clock-in before an HR correction (audit).';
COMMIT;
