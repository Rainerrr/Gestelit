-- Meeting 8 Dec 2026 integration: one union of the shared constraints that several
-- work packages needed, so no package redefines them on its own.
--
-- 1. notifications.notification_type: every value allowed before this migration
--    (20260129214917_add_station_maintenance_tracking.sql) plus
--      employee_complaint_new  (p0-complaints: new employee complaint, admin/HR only)
--      attendance_deviation    (p4-labour-hr: gross vs station time deviation alert)
-- 2. notifications.action_type: every value allowed before plus
--      view_complaints         (opens /admin/hr/complaints[/id])
--      view_attendance         (opens /admin/hr/attendance?date=)
-- 3. Grants: trigger-only functions added by the work packages are not callable
--    directly by anon/authenticated (they were executable through PUBLIC by default).
--
-- Sales reminders use their own table (sales_notifications) and its own CHECK, so they
-- need nothing here.

ALTER TABLE public.notifications
  DROP CONSTRAINT IF EXISTS notifications_notification_type_check;

ALTER TABLE public.notifications
  ADD CONSTRAINT notifications_notification_type_check
  CHECK (notification_type IN (
    'report_malfunction',
    'report_general',
    'report_scrap',
    'session_started',
    'session_completed',
    'session_aborted',
    'first_product_qa_pending',
    'job_due_soon',
    'crud_success',
    'crud_error',
    'station_maintenance_due',
    'employee_complaint_new',
    'attendance_deviation'
  ));

ALTER TABLE public.notifications
  DROP CONSTRAINT IF EXISTS notifications_action_type_check;

ALTER TABLE public.notifications
  ADD CONSTRAINT notifications_action_type_check
  CHECK (action_type IS NULL OR action_type IN (
    'view_report',
    'view_session',
    'approve_qa',
    'view_job',
    'view_maintenance',
    'view_complaints',
    'view_attendance'
  ));

DO $$
DECLARE
  fn regprocedure;
BEGIN
  FOR fn IN
    SELECT p.oid::regprocedure
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prorettype = 'trigger'::regtype
      AND p.proname IN (
        'employee_complaint_events_append_only',
        'employee_complaints_after_write',
        'employee_complaints_before_write',
        'sessions_require_released_job'
      )
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn);
  END LOOP;
END
$$;
