-- Plan 2.3 (P4): a BINA due-date change after release is FLAGGED, not applied (decision Q3 default).
-- A released job copies the BINA due date once. This view puts the job date next to the current
-- BINA date so the admin screens can show "תאריך עודכן ב-BINA". The admin then either takes the
-- BINA date (jobs.due_date is updated) or keeps the job date, which records the BINA date seen
-- in jobs.bina_due_acknowledged_date so the same change stops flagging. A later, different BINA
-- change flags again. Flag rule: lib/data/bina-date-change.ts (unit-tested).
--
-- BINA dates arrive without a zone and are stored as UTC midnight (bina_json_timestamptz runs
-- with TimeZone=UTC), so the calendar day is taken in UTC, the same way the release copies it.

ALTER TABLE public.jobs ADD COLUMN IF NOT EXISTS bina_due_acknowledged_date date NULL;
COMMENT ON COLUMN public.jobs.bina_due_acknowledged_date IS
 'BINA due date the admin chose to keep the job date against (P4 flag). NULL = nothing acknowledged.';

CREATE OR REPLACE VIEW public.job_bina_due_dates
WITH (security_invoker = true) AS
SELECT
 j.id AS job_id,
 j.job_number,
 j.due_date AS job_due_date,
 j.bina_due_acknowledged_date,
 l.bina_id,
 (b.reporting_due_at AT TIME ZONE 'UTC')::date AS bina_due_date,
 b.synced_at AS bina_synced_at
FROM public.jobs j
JOIN public.bina_gestelit_links l
  ON l.gestelit_entity_id = j.id
 AND l.gestelit_entity_type = 'job'
 AND l.bina_table = 'DFHazmRashi'
JOIN public.bina_dfhazmrashi b ON b.bina_id = l.bina_id;

REVOKE ALL ON public.job_bina_due_dates FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.job_bina_due_dates TO service_role;
NOTIFY pgrst, 'reload schema';
