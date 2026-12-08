-- SQL check for the employee complaints trigger and update RPC.
-- Run ONLY against a local throwaway database (e.g. the migcheck container):
--   docker --context colima exec -i -e PGPASSWORD=postgres gestelit-migcheck-db \
--     psql -U supabase_admin -h localhost -d <db> -v ON_ERROR_STOP=1 < tests/sql/employee-complaints.sql
-- Everything runs in one transaction that is rolled back. Prints "employee complaints SQL check: OK".
BEGIN;
INSERT INTO public.sales_users(id,email,full_name,password_hash,is_active,portal_role) VALUES
 ('00000000-0000-0000-0000-0000000000a1','hr-check@example.test','בודקת','x',true,'admin');
INSERT INTO public.workers(id,worker_code,full_name) VALUES
 ('00000000-0000-0000-0000-0000000000b1','check-7788','עובד בדיקה');

DO $$
DECLARE
  hr uuid := '00000000-0000-0000-0000-0000000000a1';
  c uuid := '00000000-0000-0000-0000-0000000000c1';
  failed boolean;
  v_events text;
  v_row public.employee_complaints;
BEGIN
  -- Anonymous rows cannot carry identity.
  BEGIN
    INSERT INTO public.employee_complaints(public_ref,category,description,is_anonymous,contact_name,contact_phone)
    VALUES ('AAAA-2222','safety','תיאור ארוך מספיק',true,'דני','0501234567');
    failed := false;
  EXCEPTION WHEN check_violation THEN failed := true; END;
  ASSERT failed, 'anonymous row with identity was accepted';

  -- Insert forces a clean "new" case and writes a created event.
  INSERT INTO public.employee_complaints(id,public_ref,category,description,is_anonymous,status,received_by)
  VALUES (c,'AAAA-2223','safety','תיאור ארוך מספיק',true,'resolved',hr);
  SELECT * INTO v_row FROM public.employee_complaints WHERE id = c;
  ASSERT v_row.status = 'new' AND v_row.received_by IS NULL, 'insert was not normalised';

  -- new -> resolved is not allowed.
  BEGIN
    PERFORM public.update_employee_complaint(c, hr, 'status', 'resolved', NULL, 'x');
    failed := false;
  EXCEPTION WHEN raise_exception THEN failed := SQLERRM = 'INVALID_STATUS_TRANSITION'; END;
  ASSERT failed, 'new -> resolved was allowed';

  PERFORM public.update_employee_complaint(c, hr, 'receive');
  BEGIN
    PERFORM public.update_employee_complaint(c, hr, 'status', 'resolved');
    failed := false;
  EXCEPTION WHEN raise_exception THEN failed := SQLERRM = 'RESOLUTION_NOTE_REQUIRED'; END;
  ASSERT failed, 'resolve without a resolution note was allowed';
  PERFORM public.update_employee_complaint(c, hr, 'assign', NULL, hr);
  PERFORM public.update_employee_complaint(c, hr, 'note', NULL, NULL, 'שיחה עם מנהל המשמרת');
  PERFORM public.update_employee_complaint(c, hr, 'status', 'resolved', NULL, 'הוחלף מגן');

  SELECT * INTO v_row FROM public.employee_complaints WHERE id = c;
  ASSERT v_row.status = 'resolved' AND v_row.received_by = hr AND v_row.received_at IS NOT NULL
    AND v_row.resolved_at IS NOT NULL AND v_row.resolution_note = 'הוחלף מגן', 'resolve did not set fields';

  SELECT string_agg(event_type || ':' || COALESCE(from_status,'') || '>' || COALESCE(to_status,'')
    || ':' || (actor_id IS NOT NULL)::text, ',' ORDER BY at) INTO v_events
  FROM public.employee_complaint_events WHERE complaint_id = c;
  ASSERT v_events = 'created:>new:false,received:new>received:true,assigned:>:true,note:>:true,status_changed:received>resolved:true',
    format('unexpected history %s', v_events);

  -- Filed content and history are immutable.
  BEGIN
    UPDATE public.employee_complaints SET description = 'שונה שונה' WHERE id = c;
    failed := false;
  EXCEPTION WHEN raise_exception THEN failed := true; END;
  ASSERT failed, 'description changed';
  BEGIN
    UPDATE public.employee_complaint_events SET note = 'x' WHERE complaint_id = c;
    failed := false;
  EXCEPTION WHEN raise_exception THEN failed := true; END;
  ASSERT failed, 'history changed';
  -- History cannot be deleted either (review fix 20261210200000), so neither can the case.
  BEGIN
    DELETE FROM public.employee_complaint_events WHERE complaint_id = c;
    failed := false;
  EXCEPTION WHEN raise_exception THEN failed := true; END;
  ASSERT failed, 'history deleted';
  BEGIN
    DELETE FROM public.employee_complaints WHERE id = c;
    failed := false;
  EXCEPTION WHEN raise_exception THEN failed := true; END;
  ASSERT failed, 'case deleted with its history';

  -- Reopen clears resolved_at; closing needs a note.
  PERFORM public.update_employee_complaint(c, hr, 'status', 'in_progress');
  SELECT * INTO v_row FROM public.employee_complaints WHERE id = c;
  ASSERT v_row.resolved_at IS NULL, 'reopen kept resolved_at';
  BEGIN
    PERFORM public.update_employee_complaint(c, hr, 'status', 'closed');
    failed := false;
  EXCEPTION WHEN raise_exception THEN failed := SQLERRM = 'NOTE_REQUIRED'; END;
  ASSERT failed, 'close without a note was allowed';

  -- Deleting a worker clears the link on a named case.
  INSERT INTO public.employee_complaints(id,public_ref,category,description,is_anonymous,contact_name,contact_phone,worker_code_entered,worker_id)
  VALUES ('00000000-0000-0000-0000-0000000000c2','BBBB-3333','pay','תיאור ארוך מספיק',false,'דני','0501234567','check-7788','00000000-0000-0000-0000-0000000000b1');
  DELETE FROM public.workers WHERE id = '00000000-0000-0000-0000-0000000000b1';
  ASSERT (SELECT worker_id IS NULL FROM public.employee_complaints WHERE id = '00000000-0000-0000-0000-0000000000c2'),
    'worker delete did not clear worker_id';

  RAISE NOTICE 'employee complaints SQL check: OK';
END $$;
ROLLBACK;
