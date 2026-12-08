-- Employee complaints (QR poster form) with a case history.
-- Service role only: the public form and the HR screens both go through API routes.
BEGIN;

CREATE TABLE IF NOT EXISTS public.employee_complaints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  public_ref text NOT NULL UNIQUE
    CHECK (public_ref ~ '^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$'),
  category text NOT NULL
    CHECK (category IN ('safety','conduct','pay','shifts','equipment','other')),
  description text NOT NULL
    CHECK (length(btrim(description)) BETWEEN 5 AND 4000),
  is_anonymous boolean NOT NULL,
  worker_id uuid REFERENCES public.workers(id) ON DELETE SET NULL,
  contact_name text CHECK (contact_name IS NULL OR length(btrim(contact_name)) BETWEEN 2 AND 120),
  contact_phone text CHECK (contact_phone IS NULL OR contact_phone ~ '^\+?[0-9]{7,15}$'),
  worker_code_entered text CHECK (worker_code_entered IS NULL OR length(worker_code_entered) BETWEEN 1 AND 40),
  attachment_path text CHECK (attachment_path IS NULL OR length(attachment_path) <= 300),
  status text NOT NULL DEFAULT 'new'
    CHECK (status IN ('new','received','in_progress','resolved','closed')),
  received_by uuid REFERENCES public.sales_users(id),
  assigned_to uuid REFERENCES public.sales_users(id),
  received_at timestamptz,
  resolved_at timestamptz,
  resolution_note text CHECK (resolution_note IS NULL OR length(resolution_note) <= 4000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- An anonymous case can never carry identity, whatever the caller sends.
  CONSTRAINT employee_complaints_anonymous_no_identity CHECK (
    NOT is_anonymous OR (
      worker_id IS NULL AND contact_name IS NULL
      AND contact_phone IS NULL AND worker_code_entered IS NULL
    )
  ),
  CONSTRAINT employee_complaints_named_has_contact CHECK (
    is_anonymous OR (contact_name IS NOT NULL AND contact_phone IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS employee_complaints_created_idx
  ON public.employee_complaints (created_at DESC);
CREATE INDEX IF NOT EXISTS employee_complaints_status_idx
  ON public.employee_complaints (status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.employee_complaint_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  complaint_id uuid NOT NULL REFERENCES public.employee_complaints(id) ON DELETE CASCADE,
  event_type text NOT NULL
    CHECK (event_type IN ('created','received','assigned','status_changed','resolution_updated','note')),
  actor_id uuid REFERENCES public.sales_users(id),
  from_status text,
  to_status text,
  note text CHECK (note IS NULL OR length(note) <= 4000),
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS employee_complaint_events_complaint_idx
  ON public.employee_complaint_events (complaint_id, at);

-- Allowed moves. Mirrored in lib/complaints/rules.ts (unit tested there).
CREATE OR REPLACE FUNCTION public.employee_complaint_transition_allowed(p_from text, p_to text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT (p_from, p_to) IN (
    ('new','received'), ('new','closed'),
    ('received','in_progress'), ('received','resolved'), ('received','closed'),
    ('in_progress','resolved'), ('in_progress','closed'),
    ('resolved','in_progress'), ('resolved','closed')
  );
$$;

CREATE OR REPLACE FUNCTION public.employee_complaints_before_write()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_actor uuid := NULLIF(current_setting('gestelit.complaint_actor', true), '')::uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.status := 'new';
    NEW.received_by := NULL;
    NEW.assigned_to := NULL;
    NEW.received_at := NULL;
    NEW.resolved_at := NULL;
    NEW.resolution_note := NULL;
    NEW.created_at := now();
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  -- The filed complaint and the filer's choice are immutable.
  IF NEW.public_ref IS DISTINCT FROM OLD.public_ref
     OR NEW.category IS DISTINCT FROM OLD.category
     OR NEW.description IS DISTINCT FROM OLD.description
     OR NEW.is_anonymous IS DISTINCT FROM OLD.is_anonymous
     OR NEW.contact_name IS DISTINCT FROM OLD.contact_name
     OR NEW.contact_phone IS DISTINCT FROM OLD.contact_phone
     OR NEW.worker_code_entered IS DISTINCT FROM OLD.worker_code_entered
     OR NEW.attachment_path IS DISTINCT FROM OLD.attachment_path
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     -- worker_id may only be cleared (worker deleted), never set or changed.
     OR (NEW.worker_id IS DISTINCT FROM OLD.worker_id AND NEW.worker_id IS NOT NULL)
  THEN
    RAISE EXCEPTION 'COMPLAINT_IMMUTABLE_FIELD';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT public.employee_complaint_transition_allowed(OLD.status, NEW.status) THEN
      RAISE EXCEPTION 'INVALID_STATUS_TRANSITION';
    END IF;
    IF NEW.status = 'received' AND NEW.received_by IS NULL THEN
      NEW.received_by := v_actor;
    END IF;
    IF NEW.status = 'resolved' THEN
      NEW.resolved_at := now();
    ELSIF NEW.status = 'in_progress' THEN
      NEW.resolved_at := NULL;
    END IF;
  END IF;

  IF NEW.received_by IS DISTINCT FROM OLD.received_by THEN
    NEW.received_at := CASE WHEN NEW.received_by IS NULL THEN NULL ELSE now() END;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.employee_complaints_after_write()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_actor uuid := NULLIF(current_setting('gestelit.complaint_actor', true), '')::uuid;
  v_note text := NULLIF(current_setting('gestelit.complaint_note', true), '');
  v_status_logged boolean := false;
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.employee_complaint_events (complaint_id, event_type, to_status)
    VALUES (NEW.id, 'created', NEW.status);
    RETURN NEW;
  END IF;

  IF NEW.received_by IS DISTINCT FROM OLD.received_by AND NEW.received_by IS NOT NULL THEN
    INSERT INTO public.employee_complaint_events
      (complaint_id, event_type, actor_id, from_status, to_status, note, details)
    VALUES (NEW.id, 'received', COALESCE(v_actor, NEW.received_by), OLD.status, NEW.status,
      CASE WHEN NEW.status IS DISTINCT FROM OLD.status THEN v_note END,
      jsonb_build_object('received_by', NEW.received_by));
    v_status_logged := NEW.status IS DISTINCT FROM OLD.status;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status AND NOT v_status_logged THEN
    INSERT INTO public.employee_complaint_events
      (complaint_id, event_type, actor_id, from_status, to_status, note)
    VALUES (NEW.id, 'status_changed', v_actor, OLD.status, NEW.status, v_note);
  END IF;

  IF NEW.assigned_to IS DISTINCT FROM OLD.assigned_to THEN
    INSERT INTO public.employee_complaint_events (complaint_id, event_type, actor_id, details)
    VALUES (NEW.id, 'assigned', v_actor,
      jsonb_build_object('assigned_to', NEW.assigned_to, 'previous', OLD.assigned_to));
  END IF;

  -- Resolving with a note already logs that note on the status event.
  IF NEW.resolution_note IS DISTINCT FROM OLD.resolution_note
     AND NOT (NEW.status IS DISTINCT FROM OLD.status AND NEW.resolution_note IS NOT DISTINCT FROM v_note) THEN
    INSERT INTO public.employee_complaint_events (complaint_id, event_type, actor_id, note)
    VALUES (NEW.id, 'resolution_updated', v_actor, NEW.resolution_note);
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS employee_complaints_before_write ON public.employee_complaints;
CREATE TRIGGER employee_complaints_before_write
  BEFORE INSERT OR UPDATE ON public.employee_complaints
  FOR EACH ROW EXECUTE FUNCTION public.employee_complaints_before_write();

DROP TRIGGER IF EXISTS employee_complaints_after_write ON public.employee_complaints;
CREATE TRIGGER employee_complaints_after_write
  AFTER INSERT OR UPDATE ON public.employee_complaints
  FOR EACH ROW EXECUTE FUNCTION public.employee_complaints_after_write();

-- History is append-only.
CREATE OR REPLACE FUNCTION public.employee_complaint_events_append_only()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'COMPLAINT_HISTORY_IMMUTABLE';
END;
$$;
DROP TRIGGER IF EXISTS employee_complaint_events_append_only ON public.employee_complaint_events;
CREATE TRIGGER employee_complaint_events_append_only
  BEFORE UPDATE ON public.employee_complaint_events
  FOR EACH ROW EXECUTE FUNCTION public.employee_complaint_events_append_only();

-- One entry point for every HR action, so each event carries its actor.
-- p_action: receive | assign | status | resolution | note
CREATE OR REPLACE FUNCTION public.update_employee_complaint(
  p_complaint_id uuid,
  p_actor uuid,
  p_action text,
  p_to_status text DEFAULT NULL,
  p_assigned_to uuid DEFAULT NULL,
  p_note text DEFAULT NULL
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_row public.employee_complaints;
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
BEGIN
  IF p_actor IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.sales_users WHERE id = p_actor AND is_active
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  IF v_note IS NOT NULL AND length(v_note) > 4000 THEN
    RAISE EXCEPTION 'NOTE_TOO_LONG';
  END IF;

  SELECT * INTO v_row FROM public.employee_complaints WHERE id = p_complaint_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;

  PERFORM set_config('gestelit.complaint_actor', p_actor::text, true);
  PERFORM set_config('gestelit.complaint_note', COALESCE(v_note, ''), true);

  IF p_action = 'receive' THEN
    IF v_row.status NOT IN ('new','received','in_progress') THEN
      RAISE EXCEPTION 'INVALID_STATUS_TRANSITION';
    END IF;
    UPDATE public.employee_complaints
    SET received_by = p_actor,
        status = CASE WHEN status = 'new' THEN 'received' ELSE status END
    WHERE id = p_complaint_id;
  ELSIF p_action = 'assign' THEN
    IF p_assigned_to IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.sales_users WHERE id = p_assigned_to AND is_active
    ) THEN
      RAISE EXCEPTION 'ASSIGNEE_INVALID';
    END IF;
    UPDATE public.employee_complaints SET assigned_to = p_assigned_to WHERE id = p_complaint_id;
  ELSIF p_action = 'status' THEN
    IF p_to_status IS NULL OR p_to_status = v_row.status THEN
      RAISE EXCEPTION 'INVALID_STATUS_TRANSITION';
    END IF;
    IF p_to_status = 'resolved' AND v_note IS NULL AND v_row.resolution_note IS NULL THEN
      RAISE EXCEPTION 'RESOLUTION_NOTE_REQUIRED';
    END IF;
    IF p_to_status = 'closed' AND v_note IS NULL THEN
      RAISE EXCEPTION 'NOTE_REQUIRED';
    END IF;
    UPDATE public.employee_complaints
    SET status = p_to_status,
        resolution_note = CASE
          WHEN p_to_status = 'resolved' AND v_note IS NOT NULL THEN v_note
          ELSE resolution_note END
    WHERE id = p_complaint_id;
  ELSIF p_action = 'resolution' THEN
    UPDATE public.employee_complaints SET resolution_note = v_note WHERE id = p_complaint_id;
  ELSIF p_action = 'note' THEN
    IF v_note IS NULL THEN RAISE EXCEPTION 'NOTE_REQUIRED'; END IF;
    INSERT INTO public.employee_complaint_events (complaint_id, event_type, actor_id, note)
    VALUES (p_complaint_id, 'note', p_actor, v_note);
    UPDATE public.employee_complaints SET updated_at = now() WHERE id = p_complaint_id;
  ELSE
    RAISE EXCEPTION 'INVALID_ACTION';
  END IF;

  PERFORM set_config('gestelit.complaint_actor', '', true);
  PERFORM set_config('gestelit.complaint_note', '', true);
  RETURN p_complaint_id;
END;
$$;

ALTER TABLE public.employee_complaints ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_complaint_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.employee_complaints, public.employee_complaint_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.employee_complaints, public.employee_complaint_events TO service_role;
DROP POLICY IF EXISTS "service manages employee complaints" ON public.employee_complaints;
CREATE POLICY "service manages employee complaints" ON public.employee_complaints
  FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "service manages employee complaint events" ON public.employee_complaint_events;
CREATE POLICY "service manages employee complaint events" ON public.employee_complaint_events
  FOR ALL TO service_role USING (true) WITH CHECK (true);

REVOKE ALL ON FUNCTION public.update_employee_complaint(uuid, uuid, text, text, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_employee_complaint(uuid, uuid, text, text, uuid, text)
  TO service_role;
REVOKE ALL ON FUNCTION public.employee_complaint_transition_allowed(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.employee_complaint_transition_allowed(text, text) TO service_role;

-- Private photo bucket; files are served only through a short-lived signed URL.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'employee-complaint-attachments',
  'employee-complaint-attachments',
  false,
  5242880,
  ARRAY['image/jpeg', 'image/png']
)
ON CONFLICT (id) DO UPDATE SET public = false;

DROP POLICY IF EXISTS "Service role uploads employee complaint attachments" ON storage.objects;
CREATE POLICY "Service role uploads employee complaint attachments"
ON storage.objects
FOR INSERT
TO service_role
WITH CHECK (bucket_id = 'employee-complaint-attachments');

COMMENT ON TABLE public.employee_complaints IS
  'Employee complaints from the QR poster form. Anonymous rows hold no identity (CHECK). Service role only.';
COMMENT ON TABLE public.employee_complaint_events IS
  'Append-only history of each complaint: who received, assigned, moved status, with notes.';

COMMIT;
