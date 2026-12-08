-- Plan 2.2 (release start date) and 2.3 (BINA due-date change flag).
-- Run after migrations 20261210130000 and 20261210131000 on a LOCAL or staging copy only.
-- Self-contained fixtures; the whole transaction rolls back.
--   psql -v ON_ERROR_STOP=1 -f tests/integration/job-release-and-bina-due.sql
BEGIN;
INSERT INTO public.stations(id,name,code) VALUES
 ('00000000-0000-4000-8000-0000000000a1','QA כריכה','qa-p2-bind'),
 ('00000000-0000-4000-8000-0000000000a2','QA חיתוך','qa-p2-cut');
INSERT INTO public.workers(id,worker_code,full_name) VALUES
 ('00000000-0000-4000-8000-0000000000b1','qa-p2-w1','QA עובד');
INSERT INTO public.bina_dfhazmrashi(bina_id,data) VALUES
 ('qa-p2-990001', jsonb_build_object('MisparDFHazmana',990001,'ShemLako','QA לקוח','Koteret','QA ספר 120 עמ׳',
   'Kamut',250,'Status1','12 . כריכה','TarikKabala','2026-12-01T00:00:00','TarikAspaka','2026-12-20T00:00:00'));

DO $test$
DECLARE
 preview jsonb; result jsonb; v_job uuid; v_status uuid; tomorrow timestamptz; drift record;
BEGIN
 -- Cutoff is the start of tomorrow in Israel, so today's midnight is released and tomorrow's is not.
 tomorrow := public.job_release_cutoff();
 IF NOT public.job_is_released(NULL) THEN RAISE EXCEPTION 'NULL release must mean released'; END IF;
 IF NOT public.job_is_released(tomorrow - interval '1 day') THEN RAISE EXCEPTION 'today must be released'; END IF;
 IF public.job_is_released(tomorrow) THEN RAISE EXCEPTION 'tomorrow must be scheduled'; END IF;
 IF public.job_release_cutoff('2026-03-27 21:30:00+00') <> '2026-03-28 21:00:00+00' THEN
  RAISE EXCEPTION 'DST start cutoff wrong: %', public.job_release_cutoff('2026-03-27 21:30:00+00');
 END IF;

 -- Preview carries the date and binds it into the fingerprint.
 preview := public.rpc_prepare_bina_job('qa-p2-990001', ARRAY['00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-0000000000a2']::uuid[],
  NULL, '{}'::jsonb, NULL, false, false, tomorrow);
 IF (preview->>'releaseAt')::timestamptz <> tomorrow OR (preview->>'releasedNow')::boolean THEN RAISE EXCEPTION 'preview lacks release date: %', preview; END IF;
 IF preview->>'previewHash' = (public.rpc_prepare_bina_job('qa-p2-990001', ARRAY['00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-0000000000a2']::uuid[],
   NULL, '{}'::jsonb, NULL, false, false, NULL))->>'previewHash' THEN RAISE EXCEPTION 'release date not in fingerprint'; END IF;

 result := public.rpc_prepare_bina_job('qa-p2-990001', ARRAY['00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-0000000000a2']::uuid[],
  NULL, '{}'::jsonb, preview->>'previewHash', true, true, tomorrow);
 v_job := (result#>>'{job,id}')::uuid;
 IF (SELECT release_at FROM public.jobs WHERE id=v_job) <> tomorrow THEN RAISE EXCEPTION 'job lacks release date'; END IF;
 IF (SELECT due_date FROM public.jobs WHERE id=v_job) <> date '2026-12-20' THEN RAISE EXCEPTION 'due date copied wrong'; END IF;

 -- A scheduled job cannot be bound to a session, whatever path inserts it.
 INSERT INTO public.status_definitions(scope,label_he,machine_state) VALUES ('global','QA עצירה','stoppage') RETURNING id INTO v_status;
 BEGIN
  INSERT INTO public.sessions(worker_id,station_id,job_id,current_status_id)
  VALUES ('00000000-0000-4000-8000-0000000000b1','00000000-0000-4000-8000-0000000000a1',v_job,v_status);
  RAISE EXCEPTION 'scheduled job was bound';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM <> 'JOB_NOT_RELEASED' THEN RAISE; END IF;
 END;

 -- Released today: binding works.
 UPDATE public.jobs SET release_at = tomorrow - interval '1 day' WHERE id=v_job;
 INSERT INTO public.sessions(worker_id,station_id,job_id,current_status_id)
 VALUES ('00000000-0000-4000-8000-0000000000b1','00000000-0000-4000-8000-0000000000a1',v_job,v_status);

 -- BINA moves the date: the job keeps its date, and the view exposes the difference.
 SELECT * INTO drift FROM public.job_bina_due_dates WHERE job_id=v_job;
 IF drift.bina_due_date IS DISTINCT FROM drift.job_due_date THEN RAISE EXCEPTION 'false drift: %', drift; END IF;
 UPDATE public.bina_dfhazmrashi SET data = data || '{"TarikAspaka":"2026-12-24T00:00:00"}'::jsonb WHERE bina_id='qa-p2-990001';
 SELECT * INTO drift FROM public.job_bina_due_dates WHERE job_id=v_job;
 IF drift.bina_due_date <> date '2026-12-24' OR drift.job_due_date <> date '2026-12-20' THEN RAISE EXCEPTION 'drift not visible: %', drift; END IF;

 IF has_table_privilege('anon','public.job_bina_due_dates','SELECT') OR has_table_privilege('authenticated','public.job_bina_due_dates','SELECT') THEN
  RAISE EXCEPTION 'view exposed to client roles';
 END IF;
 IF has_function_privilege('anon','public.rpc_prepare_bina_job(text,uuid[],uuid,jsonb,text,boolean,boolean,timestamptz)','EXECUTE') THEN
  RAISE EXCEPTION 'release RPC exposed to anon';
 END IF;
END $test$;
SELECT 'PASS: release date gates binding; BINA date change is visible, job date unchanged' AS result;
ROLLBACK;
