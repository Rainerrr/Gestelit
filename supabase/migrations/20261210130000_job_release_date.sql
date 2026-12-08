-- Plan 2.2 (P3): one release start date per released PKA.
-- jobs.release_at NULL = released now. A job with a date is visible to workers from the start of
-- that day in Israel, and hidden before. Admin screens keep seeing scheduled jobs.
-- The application applies the same rule in lib/data/job-release.ts; keep them in step.

ALTER TABLE public.jobs ADD COLUMN IF NOT EXISTS release_at timestamptz NULL;
COMMENT ON COLUMN public.jobs.release_at IS
 'Release start (P3). NULL = released. Workers see the job from the start of this day, Asia/Jerusalem.';
CREATE INDEX IF NOT EXISTS idx_jobs_release_at ON public.jobs(release_at) WHERE release_at IS NOT NULL;

-- Start of tomorrow in Israel: anything released before it is visible today.
CREATE OR REPLACE FUNCTION public.job_release_cutoff(p_now timestamptz DEFAULT now())
RETURNS timestamptz LANGUAGE sql STABLE
SET search_path = pg_catalog, public
AS $$
 SELECT ((date_trunc('day', p_now AT TIME ZONE 'Asia/Jerusalem') + interval '1 day') AT TIME ZONE 'Asia/Jerusalem');
$$;

CREATE OR REPLACE FUNCTION public.job_is_released(p_release_at timestamptz, p_now timestamptz DEFAULT now())
RETURNS boolean LANGUAGE sql STABLE
SET search_path = pg_catalog, public
AS $$
 SELECT p_release_at IS NULL OR p_release_at < public.job_release_cutoff(p_now);
$$;

REVOKE ALL ON FUNCTION public.job_release_cutoff(timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.job_is_released(timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.job_release_cutoff(timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.job_is_released(timestamptz, timestamptz) TO service_role;

-- Backstop for every path that binds a worker session to a job (create_session_atomic,
-- bind_job_item_atomic, the legacy POST /api/jobs): a scheduled job cannot be bound.
-- Only a change of job fires it, so sessions already running are never interrupted.
CREATE OR REPLACE FUNCTION public.sessions_require_released_job()
RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
 v_release_at timestamptz;
BEGIN
 IF NEW.job_id IS NULL THEN RETURN NEW; END IF;
 IF TG_OP = 'UPDATE' AND NEW.job_id IS NOT DISTINCT FROM OLD.job_id THEN RETURN NEW; END IF;
 SELECT release_at INTO v_release_at FROM public.jobs WHERE id = NEW.job_id;
 IF NOT public.job_is_released(v_release_at) THEN
  RAISE EXCEPTION 'JOB_NOT_RELEASED' USING ERRCODE = 'P0001';
 END IF;
 RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sessions_require_released_job ON public.sessions;
CREATE TRIGGER sessions_require_released_job
 BEFORE INSERT OR UPDATE OF job_id ON public.sessions
 FOR EACH ROW EXECUTE FUNCTION public.sessions_require_released_job();

-- Release RPC gains p_release_at (in the preview, the fingerprint and the created job).
-- The old 7-argument signature is dropped so a named call can never be ambiguous; a call
-- without p_release_at still resolves here through the default.
DROP FUNCTION IF EXISTS public.rpc_prepare_bina_job(text,uuid[],uuid,jsonb,text,boolean,boolean);

CREATE OR REPLACE FUNCTION public.rpc_prepare_bina_job(
 p_bina_id text,
 p_station_ids uuid[] DEFAULT '{}',
 p_preset_id uuid DEFAULT NULL,
 p_approval_flags jsonb DEFAULT '{}',
 p_preview_hash text DEFAULT NULL,
 p_commit boolean DEFAULT false,
 p_readiness_confirmed boolean DEFAULT false,
 p_release_at timestamptz DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, public
SET statement_timeout = '8s'
SET lock_timeout = '3s'
AS $$
DECLARE
 src public.bina_dfhazmrashi%ROWTYPE;
 wo public.stg_bina_work_orders%ROWTYPE;
 route jsonb;
 route_ids uuid[];
 fingerprint text;
 preview jsonb;
 j public.jobs%ROWTYPE;
 it public.job_items%ROWTYPE;
 step_id uuid;
 step jsonb;
 existing_job uuid;
 existing_item uuid;
 blockers text[] := '{}';
BEGIN
 -- All import writers for this source serialize; idempotent retry never duplicates.
 PERFORM pg_advisory_xact_lock(hashtextextended('bina-import:' || p_bina_id,0));
 SELECT * INTO src FROM public.bina_dfhazmrashi WHERE bina_id = p_bina_id FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'BINA_WORK_ORDER_NOT_FOUND'; END IF;
 SELECT * INTO wo FROM public.stg_bina_work_orders WHERE bina_id = p_bina_id;
 IF wo.work_order_id IS NULL OR wo.work_order_id <= 0 THEN RAISE EXCEPTION 'BINA_WORK_ORDER_INVALID'; END IF;
 IF wo.quantity IS NULL OR wo.quantity <= 0 OR trunc(wo.quantity) <> wo.quantity OR wo.quantity > 2147483647 THEN
  blockers := array_append(blockers,'חסרה כמות מוצר מוגמר תקינה בכותרת BINA');
 END IF;
 IF nullif(btrim(wo.customer_name),'') IS NULL OR nullif(btrim(wo.title),'') IS NULL THEN
  blockers := array_append(blockers,'חסרים שם לקוח או תיאור עבודה');
 END IF;
 IF coalesce(wo.customer_name,'') ~ '\?{3,}|�' OR coalesce(wo.title,'') ~ '\?{3,}|�' THEN
  blockers := array_append(blockers,'שם הלקוח או התיאור פגומים במקור ודורשים תיקון');
 END IF;
 IF coalesce(wo.status_text,'') ~ 'נשלח|נשלחה|הושלם|הושלמה|בוטל|בוטלה|סגור|סגורה' THEN
  blockers := array_append(blockers,'סטטוס BINA מציין עבודה שנשלחה, הושלמה או בוטלה');
 END IF;
 IF coalesce(wo.status_text,'') LIKE '%אין קבצים%' THEN
  blockers := array_append(blockers,'סטטוס BINA מציין שחסרים קבצים');
 END IF;
 IF p_preset_id IS NOT NULL THEN
  PERFORM 1 FROM public.pipeline_presets WHERE id=p_preset_id AND is_active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PRESET_NOT_FOUND'; END IF;
  SELECT jsonb_agg(jsonb_build_object('station_id',station_id,'position',position,
    'requires_first_product_approval',requires_first_product_approval,'agent_config',agent_config) ORDER BY position)
   INTO route FROM public.pipeline_preset_steps WHERE pipeline_preset_id=p_preset_id;
 ELSE
  SELECT jsonb_agg(jsonb_build_object('station_id',id,'position',ord,
    'requires_first_product_approval',coalesce((p_approval_flags->>id::text)::boolean,false),'agent_config',NULL) ORDER BY ord)
   INTO route FROM unnest(p_station_ids) WITH ORDINALITY t(id,ord);
 END IF;
 IF route IS NULL OR jsonb_array_length(route)=0 OR jsonb_array_length(route)>50 THEN RAISE EXCEPTION 'PIPELINE_REQUIRED'; END IF;
 SELECT array_agg((v->>'station_id')::uuid) INTO route_ids FROM jsonb_array_elements(route) v;
 IF cardinality(route_ids) <> (SELECT count(DISTINCT x) FROM unnest(route_ids) x) THEN RAISE EXCEPTION 'DUPLICATE_STATION'; END IF;
 PERFORM 1 FROM public.stations WHERE id=ANY(route_ids) AND is_active FOR SHARE;
 IF (SELECT count(*) FROM public.stations WHERE id=ANY(route_ids) AND is_active) <> cardinality(route_ids) THEN RAISE EXCEPTION 'INACTIVE_STATION'; END IF;
 -- Stable fingerprint ignores sync timestamps, but binds raw source, complete reviewed route
 -- and the release start date. With no date it equals the previous fingerprint.
 fingerprint := md5(src.data::text || route::text || coalesce(p_preset_id::text,'') || coalesce(p_release_at::text,''));
 SELECT gestelit_entity_id INTO existing_job FROM public.bina_gestelit_links
  WHERE bina_table='DFHazmRashi' AND bina_id=p_bina_id AND gestelit_entity_type='job';
 SELECT gestelit_entity_id INTO existing_item FROM public.bina_gestelit_links
  WHERE bina_table='DFHazmRashi' AND bina_id=p_bina_id AND gestelit_entity_type='job_item';
 preview := jsonb_build_object('dryRun',true,'previewHash',fingerprint,'workOrder',to_jsonb(wo),
  'itemCount',1,'plannedQuantity',wo.quantity,'quantityBasis','BINA header finished-product quantity; operation/sheet quantities are excluded',
  'route',route,'blockers',to_jsonb(blockers),'canImport',cardinality(blockers)=0,
  'warnings',jsonb_build_array('יש לאמת קבצים, חומרים ותחנות לפני שחרור העבודה לעובד.','נוצר מוצר מוגמר אחד בכמות כותרת הפק״ע. לעבודה מרובת מוצרים נדרשת חלוקה ידנית.'),
  'existingJobId',existing_job,
  'releaseAt',p_release_at,'releasedNow',public.job_is_released(p_release_at));
 IF NOT p_commit THEN RETURN preview; END IF;
 IF existing_job IS NOT NULL AND existing_item IS NOT NULL THEN
  SELECT * INTO j FROM public.jobs WHERE id=existing_job;
  SELECT * INTO it FROM public.job_items WHERE id=existing_item AND job_id=existing_job;
  IF j.id IS NULL OR it.id IS NULL THEN RAISE EXCEPTION 'BINA_LINK_REQUIRES_REPAIR'; END IF;
  RETURN jsonb_build_object('job',to_jsonb(j),'items',jsonb_build_array(to_jsonb(it)),'linkedExistingJob',true);
 END IF;
 IF existing_job IS NOT NULL OR existing_item IS NOT NULL THEN RAISE EXCEPTION 'BINA_PARTIAL_IMPORT_REQUIRES_REPAIR'; END IF;
 IF p_preview_hash IS DISTINCT FROM fingerprint THEN RAISE EXCEPTION 'BINA_PREVIEW_CHANGED'; END IF;
 IF cardinality(blockers)>0 THEN RAISE EXCEPTION 'BINA_PREPARATION_BLOCKED'; END IF;
 IF NOT p_readiness_confirmed THEN RAISE EXCEPTION 'BINA_READINESS_CONFIRMATION_REQUIRED'; END IF;
 IF EXISTS (SELECT 1 FROM public.jobs WHERE job_number=wo.work_order_id::text) THEN RAISE EXCEPTION 'BINA_EXISTING_JOB_REQUIRES_REVIEW'; END IF;
 INSERT INTO public.jobs(job_number,customer_name,description,due_date,release_at)
 VALUES (wo.work_order_id::text,wo.customer_name,wo.title,(wo.due_at AT TIME ZONE 'UTC')::date,p_release_at) RETURNING * INTO j;
 INSERT INTO public.job_items(job_id,name,pipeline_preset_id,planned_quantity,is_active)
 VALUES(j.id,wo.title,p_preset_id,wo.quantity::integer,true) RETURNING * INTO it;
 FOR step IN SELECT value FROM jsonb_array_elements(route) LOOP
  INSERT INTO public.job_item_steps(job_item_id,station_id,position,is_terminal,requires_first_product_approval,agent_config)
  VALUES(it.id,(step->>'station_id')::uuid,(step->>'position')::integer,
    (step->>'position')::integer=(SELECT max((x->>'position')::integer) FROM jsonb_array_elements(route) x),
    (step->>'requires_first_product_approval')::boolean,nullif(step->'agent_config','null'::jsonb)) RETURNING id INTO step_id;
  INSERT INTO public.wip_balances(job_item_id,job_item_step_id,good_reported,scrap_reported) VALUES(it.id,step_id,0,0);
 END LOOP;
 INSERT INTO public.job_item_progress(job_item_id,completed_good,completed_scrap) VALUES(it.id,0,0);
 INSERT INTO public.bina_gestelit_links(bina_table,bina_id,gestelit_entity_type,gestelit_entity_id,created_by,metadata)
 VALUES ('DFHazmRashi',p_bina_id,'job',j.id,'admin-reviewed-import',jsonb_build_object('work_order_id',wo.work_order_id,'preview_hash',fingerprint)),
 ('DFHazmRashi',p_bina_id,'job_item',it.id,'admin-reviewed-import',jsonb_build_object('quantity_basis','header_finished_product','preview_hash',fingerprint));
 INSERT INTO public.bina_import_audit(bina_id,job_id,preview_hash,source_snapshot,route_snapshot)
 VALUES(p_bina_id,j.id,fingerprint,to_jsonb(wo) || jsonb_build_object('release_at',p_release_at),route);
 RETURN jsonb_build_object('job',to_jsonb(j),'items',jsonb_build_array(to_jsonb(it)),'linkedExistingJob',false);
END;
$$;
REVOKE ALL ON FUNCTION public.rpc_prepare_bina_job(text,uuid[],uuid,jsonb,text,boolean,boolean,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_prepare_bina_job(text,uuid[],uuid,jsonb,text,boolean,boolean,timestamptz) TO service_role;
NOTIFY pgrst, 'reload schema';
