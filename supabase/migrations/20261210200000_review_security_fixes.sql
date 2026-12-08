-- Integration review fixes (meeting 8 Dec 2026), security and data retention.
--
-- 1. notifications is read only by the server with the service role
--    (lib/data/notifications.ts, app/api/admin/notifications/*). Its only policy had no
--    TO clause (it applied to PUBLIC) and on hosted Supabase the default privileges give
--    anon/authenticated ALL on new tables, so the public anon key could read every admin
--    notification, including the new HR types (attendance_deviation, employee_complaint_new).
-- 2. HR rows (attendance punches, hourly rates, reconciliation results) are payroll
--    records: deleting a worker must not silently cascade them away. RESTRICT instead;
--    the admin delete flow refuses with a Hebrew message and suggests deactivating.
-- 3. Complaint history is append-only at the database level: DELETE is blocked as well
--    as UPDATE (a complaint therefore cannot be deleted with its history either).
-- 4. whatsapp_link_start counts recent code requests per user on portal_access_audit,
--    which had only its primary key.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1. notifications: service role only.
REVOKE ALL ON public.notifications FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.notifications TO service_role;
DROP POLICY IF EXISTS "Allow all for service role" ON public.notifications;
CREATE POLICY "Allow all for service role" ON public.notifications
  FOR ALL TO service_role USING (true) WITH CHECK (true);

-- 2. Keep HR records when a worker row is deleted.
ALTER TABLE public.worker_attendance
  DROP CONSTRAINT IF EXISTS worker_attendance_worker_id_fkey,
  ADD CONSTRAINT worker_attendance_worker_id_fkey
    FOREIGN KEY (worker_id) REFERENCES public.workers(id) ON DELETE RESTRICT;
ALTER TABLE public.worker_hourly_rates
  DROP CONSTRAINT IF EXISTS worker_hourly_rates_worker_id_fkey,
  ADD CONSTRAINT worker_hourly_rates_worker_id_fkey
    FOREIGN KEY (worker_id) REFERENCES public.workers(id) ON DELETE RESTRICT;
ALTER TABLE public.attendance_reconciliations
  DROP CONSTRAINT IF EXISTS attendance_reconciliations_worker_id_fkey,
  ADD CONSTRAINT attendance_reconciliations_worker_id_fkey
    FOREIGN KEY (worker_id) REFERENCES public.workers(id) ON DELETE RESTRICT;

-- 3. Complaint history: no UPDATE and no DELETE.
DROP TRIGGER IF EXISTS employee_complaint_events_append_only ON public.employee_complaint_events;
CREATE TRIGGER employee_complaint_events_append_only
  BEFORE UPDATE OR DELETE ON public.employee_complaint_events
  FOR EACH ROW EXECUTE FUNCTION public.employee_complaint_events_append_only();

-- 4. Rate check of WhatsApp link codes.
CREATE INDEX IF NOT EXISTS portal_access_audit_target_action_at
  ON public.portal_access_audit (target_id, action, created_at DESC);

COMMIT;
