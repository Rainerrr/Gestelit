-- WhatsApp "גסטליט" (plan 4.1 / S7). Built disabled: nothing here sends anything.
-- A portal user links their own phone by a one-time code; the webhook answers only
-- a verified, unrevoked link of an active user, inside that user's own scope.
BEGIN;

CREATE TABLE IF NOT EXISTS public.portal_whatsapp_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.sales_users(id) ON DELETE CASCADE,
  phone_e164 text NOT NULL CHECK (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  otp_hash text,
  otp_expires_at timestamptz,
  otp_attempts integer NOT NULL DEFAULT 0 CHECK (otp_attempts >= 0),
  verified_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid REFERENCES public.sales_users(id),
  ai_session_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- A phone belongs to at most one live (pending or verified) link, and a user has at most one.
-- Revoked rows stay as history.
CREATE UNIQUE INDEX IF NOT EXISTS portal_whatsapp_links_phone_live_uidx
  ON public.portal_whatsapp_links (phone_e164) WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS portal_whatsapp_links_user_live_uidx
  ON public.portal_whatsapp_links (user_id) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS public.whatsapp_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_e164 text NOT NULL,
  user_id uuid REFERENCES public.sales_users(id) ON DELETE SET NULL,
  direction text NOT NULL CHECK (direction IN ('in', 'out')),
  wa_message_id text,
  purpose text NOT NULL DEFAULT 'chat'
    CHECK (purpose IN ('chat', 'reply', 'refusal', 'rate_limited', 'otp', 'notice', 'error', 'unsupported')),
  status text NOT NULL DEFAULT 'received'
    CHECK (status IN ('received', 'sent', 'not_sent_disabled', 'failed')),
  -- Text from unknown numbers is never stored; only known staff turns keep a body.
  body text CHECK (body IS NULL OR length(body) <= 8000),
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Meta redelivers a webhook when the reply is slow: the second copy must not run twice.
CREATE UNIQUE INDEX IF NOT EXISTS whatsapp_messages_inbound_wa_id_uidx
  ON public.whatsapp_messages (wa_message_id) WHERE direction = 'in' AND wa_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS whatsapp_messages_phone_created_idx
  ON public.whatsapp_messages (phone_e164, created_at DESC);
CREATE INDEX IF NOT EXISTS whatsapp_messages_user_created_idx
  ON public.whatsapp_messages (user_id, created_at DESC) WHERE user_id IS NOT NULL;

ALTER TABLE public.portal_whatsapp_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.portal_whatsapp_links, public.whatsapp_messages FROM anon, authenticated;
GRANT ALL ON public.portal_whatsapp_links, public.whatsapp_messages TO service_role;
DROP POLICY IF EXISTS "service manages whatsapp links" ON public.portal_whatsapp_links;
CREATE POLICY "service manages whatsapp links" ON public.portal_whatsapp_links
  FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "service manages whatsapp messages" ON public.whatsapp_messages;
CREATE POLICY "service manages whatsapp messages" ON public.whatsapp_messages
  FOR ALL TO service_role USING (true) WITH CHECK (true);

-- Start (or restart) linking a phone for the signed-in user. The code hash is made by the app.
-- Returns status: started | already_linked | phone_in_use | too_many | inactive.
CREATE OR REPLACE FUNCTION public.whatsapp_link_start(p_user uuid, p_phone text, p_otp_hash text, p_ttl_seconds integer DEFAULT 600)
RETURNS TABLE (status text, link_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
#variable_conflict use_column
DECLARE live public.portal_whatsapp_links; recent integer; new_id uuid;
BEGIN
  IF p_phone !~ '^\+[1-9][0-9]{7,14}$' OR coalesce(length(p_otp_hash), 0) < 32 THEN
    RAISE EXCEPTION 'INVALID_INPUT';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('whatsapp-link:' || p_phone));
  PERFORM pg_advisory_xact_lock(hashtext('whatsapp-user:' || p_user::text));
  IF NOT EXISTS (SELECT 1 FROM public.sales_users WHERE id = p_user AND is_active) THEN
    RETURN QUERY SELECT 'inactive'::text, NULL::uuid; RETURN;
  END IF;
  SELECT count(*) INTO recent FROM public.portal_access_audit
   WHERE target_id = p_user AND action = 'whatsapp_code_sent' AND created_at > now() - interval '1 hour';
  IF recent >= 5 THEN
    RETURN QUERY SELECT 'too_many'::text, NULL::uuid; RETURN;
  END IF;
  -- The user's own verified link must be disconnected first; a pending one is replaced.
  SELECT * INTO live FROM public.portal_whatsapp_links WHERE user_id = p_user AND revoked_at IS NULL FOR UPDATE;
  IF FOUND AND live.verified_at IS NOT NULL THEN
    RETURN QUERY SELECT 'already_linked'::text, live.id; RETURN;
  END IF;
  IF FOUND THEN
    UPDATE public.portal_whatsapp_links SET revoked_at = now(), revoked_by = p_user, otp_hash = NULL, updated_at = now() WHERE id = live.id;
  END IF;
  -- Someone else's live link on this phone: a verified one or an unexpired code blocks it.
  SELECT * INTO live FROM public.portal_whatsapp_links WHERE phone_e164 = p_phone AND revoked_at IS NULL FOR UPDATE;
  IF FOUND THEN
    IF live.verified_at IS NOT NULL OR live.otp_expires_at > now() THEN
      RETURN QUERY SELECT 'phone_in_use'::text, NULL::uuid; RETURN;
    END IF;
    UPDATE public.portal_whatsapp_links SET revoked_at = now(), otp_hash = NULL, updated_at = now() WHERE id = live.id;
  END IF;
  INSERT INTO public.portal_whatsapp_links (user_id, phone_e164, otp_hash, otp_expires_at)
  VALUES (p_user, p_phone, p_otp_hash, now() + make_interval(secs => greatest(60, least(p_ttl_seconds, 1800))))
  RETURNING id INTO new_id;
  INSERT INTO public.portal_access_audit (actor_id, target_id, action, details)
  VALUES (p_user, p_user, 'whatsapp_code_sent', jsonb_build_object('phone_suffix', right(p_phone, 4)));
  RETURN QUERY SELECT 'started'::text, new_id;
END; $$;

-- Check a code. Five wrong tries burn the code. Returns verified | wrong_code | expired | no_pending.
CREATE OR REPLACE FUNCTION public.whatsapp_link_verify(p_user uuid, p_otp_hash text)
RETURNS TABLE (status text, phone_e164 text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
#variable_conflict use_column
DECLARE live public.portal_whatsapp_links;
BEGIN
  SELECT * INTO live FROM public.portal_whatsapp_links l
   WHERE l.user_id = p_user AND l.revoked_at IS NULL AND l.verified_at IS NULL FOR UPDATE;
  IF NOT FOUND OR live.otp_hash IS NULL THEN
    RETURN QUERY SELECT 'no_pending'::text, NULL::text; RETURN;
  END IF;
  IF live.otp_expires_at <= now() OR live.otp_attempts >= 5 THEN
    UPDATE public.portal_whatsapp_links SET revoked_at = now(), otp_hash = NULL, updated_at = now() WHERE id = live.id;
    RETURN QUERY SELECT 'expired'::text, NULL::text; RETURN;
  END IF;
  IF live.otp_hash IS DISTINCT FROM p_otp_hash THEN
    UPDATE public.portal_whatsapp_links SET otp_attempts = otp_attempts + 1, updated_at = now() WHERE id = live.id;
    INSERT INTO public.portal_access_audit (actor_id, target_id, action, details)
    VALUES (p_user, p_user, 'whatsapp_code_wrong', jsonb_build_object('attempt', live.otp_attempts + 1));
    RETURN QUERY SELECT 'wrong_code'::text, NULL::text; RETURN;
  END IF;
  UPDATE public.portal_whatsapp_links
     SET verified_at = now(), otp_hash = NULL, otp_expires_at = NULL, updated_at = now()
   WHERE id = live.id;
  INSERT INTO public.portal_access_audit (actor_id, target_id, action, details)
  VALUES (p_user, p_user, 'whatsapp_linked', jsonb_build_object('phone_suffix', right(live.phone_e164, 4)));
  RETURN QUERY SELECT 'verified'::text, live.phone_e164;
END; $$;

-- Disconnect a user's live link (pending or verified). The actor is the user or an admin.
CREATE OR REPLACE FUNCTION public.whatsapp_link_revoke(p_actor uuid, p_user uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
#variable_conflict use_column
DECLARE live public.portal_whatsapp_links;
BEGIN
  IF p_actor <> p_user AND NOT EXISTS (
    SELECT 1 FROM public.sales_users WHERE id = p_actor AND is_active AND portal_role = 'admin'
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  SELECT * INTO live FROM public.portal_whatsapp_links WHERE user_id = p_user AND revoked_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.portal_whatsapp_links SET revoked_at = now(), revoked_by = p_actor, otp_hash = NULL, updated_at = now() WHERE id = live.id;
  INSERT INTO public.portal_access_audit (actor_id, target_id, action, details)
  VALUES (p_actor, p_user, 'whatsapp_revoked', jsonb_build_object('phone_suffix', right(live.phone_e164, 4), 'was_verified', live.verified_at IS NOT NULL));
  RETURN true;
END; $$;

-- Record one inbound message and count this phone's recent inbound traffic in the same step.
-- A duplicate Meta delivery returns inserted = false and is not processed again.
CREATE OR REPLACE FUNCTION public.whatsapp_record_inbound(p_phone text, p_wa_message_id text, p_user uuid, p_body text)
RETURNS TABLE (inserted boolean, recent_10min integer, recent_day integer, refusals_day integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
#variable_conflict use_column
DECLARE new_id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('whatsapp-in:' || p_phone));
  INSERT INTO public.whatsapp_messages (phone_e164, user_id, direction, wa_message_id, purpose, status, body)
  VALUES (p_phone, p_user, 'in', nullif(p_wa_message_id, ''), 'chat', 'received',
          CASE WHEN p_user IS NULL THEN NULL ELSE left(p_body, 8000) END)
  ON CONFLICT (wa_message_id) WHERE direction = 'in' AND wa_message_id IS NOT NULL DO NOTHING
  RETURNING id INTO new_id;
  RETURN QUERY SELECT
    new_id IS NOT NULL,
    (SELECT count(*)::integer FROM public.whatsapp_messages m WHERE m.phone_e164 = p_phone AND m.direction = 'in' AND m.created_at > now() - interval '10 minutes'),
    (SELECT count(*)::integer FROM public.whatsapp_messages m WHERE m.phone_e164 = p_phone AND m.direction = 'in' AND m.created_at > now() - interval '1 day'),
    (SELECT count(*)::integer FROM public.whatsapp_messages m WHERE m.phone_e164 = p_phone AND m.direction = 'out' AND m.purpose IN ('refusal', 'rate_limited') AND m.created_at > now() - interval '1 day');
END; $$;

REVOKE ALL ON FUNCTION public.whatsapp_link_start(uuid, text, text, integer),
  public.whatsapp_link_verify(uuid, text),
  public.whatsapp_link_revoke(uuid, uuid),
  public.whatsapp_record_inbound(text, text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.whatsapp_link_start(uuid, text, text, integer),
  public.whatsapp_link_verify(uuid, text),
  public.whatsapp_link_revoke(uuid, uuid),
  public.whatsapp_record_inbound(text, text, uuid, text) TO service_role;

COMMIT;
