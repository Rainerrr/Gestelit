-- Release 9 Dec 2026 (login resilience + employee complaints QR), on top of production 460f820.
-- The complaint-related subset of 20261210190000_meeting_integration_union.sql and
-- 20261210200000_review_security_fixes.sql. Every statement is idempotent, so applying those
-- full migrations later (with the rest of the meeting work) repeats it harmlessly.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1. Allow the complaint notification type and its action (all earlier values kept).
--    attendance_deviation / view_attendance are pre-allowed so the later union is a no-op change.
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_notification_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_notification_type_check
  CHECK (notification_type IN (
    'report_malfunction','report_general','report_scrap','session_started','session_completed',
    'session_aborted','first_product_qa_pending','job_due_soon','crud_success','crud_error',
    'station_maintenance_due','employee_complaint_new','attendance_deviation'));
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_action_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_action_type_check
  CHECK (action_type IS NULL OR action_type IN (
    'view_report','view_session','approve_qa','view_job','view_maintenance',
    'view_complaints','view_attendance'));

-- 2. notifications is read only by the server (service role). Its only policy had no TO clause,
--    so the public anon key could read every admin notification. Service role only.
REVOKE ALL ON public.notifications FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.notifications TO service_role;
DROP POLICY IF EXISTS "Allow all for service role" ON public.notifications;
CREATE POLICY "Allow all for service role" ON public.notifications
  FOR ALL TO service_role USING (true) WITH CHECK (true);

-- 3. Complaint history is append-only: no UPDATE and no DELETE.
DROP TRIGGER IF EXISTS employee_complaint_events_append_only ON public.employee_complaint_events;
CREATE TRIGGER employee_complaint_events_append_only
  BEFORE UPDATE OR DELETE ON public.employee_complaint_events
  FOR EACH ROW EXECUTE FUNCTION public.employee_complaint_events_append_only();

-- 4. Trigger-only complaint functions are not callable by anon/authenticated.
DO $$
DECLARE fn regprocedure;
BEGIN
  FOR fn IN
    SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prorettype = 'trigger'::regtype
      AND p.proname IN ('employee_complaint_events_append_only','employee_complaints_after_write','employee_complaints_before_write')
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn);
  END LOOP;
END $$;

COMMIT;
