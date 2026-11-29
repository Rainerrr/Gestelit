-- Named access retains sales_user IDs, customer ownership and existing passwords.
BEGIN;
ALTER TABLE public.sales_users ADD COLUMN IF NOT EXISTS portal_role text NOT NULL DEFAULT 'sales' CHECK (portal_role IN ('admin','purchasing','sales'));
ALTER TABLE public.sales_users ADD COLUMN IF NOT EXISTS session_version integer NOT NULL DEFAULT 0;
CREATE OR REPLACE FUNCTION public.portal_revoke_changed_access() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF NEW.password_hash IS DISTINCT FROM OLD.password_hash OR NEW.portal_role IS DISTINCT FROM OLD.portal_role OR NEW.is_active IS DISTINCT FROM OLD.is_active THEN
 NEW.session_version := OLD.session_version + 1;
 END IF;
 RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS portal_revoke_changed_access ON public.sales_users;
CREATE TRIGGER portal_revoke_changed_access BEFORE UPDATE ON public.sales_users FOR EACH ROW EXECUTE FUNCTION public.portal_revoke_changed_access();
CREATE TABLE IF NOT EXISTS public.portal_invitations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES public.sales_users(id),
 token_hash text NOT NULL UNIQUE, expires_at timestamptz NOT NULL, accepted_at timestamptz,
 created_by uuid NOT NULL REFERENCES public.sales_users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.portal_access_audit (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_id uuid NOT NULL REFERENCES public.sales_users(id),
 target_id uuid NOT NULL REFERENCES public.sales_users(id), action text NOT NULL, details jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.portal_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portal_access_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.portal_invitations, public.portal_access_audit FROM anon, authenticated;
GRANT ALL ON public.portal_invitations, public.portal_access_audit TO service_role;
CREATE POLICY "service manages invitations" ON public.portal_invitations FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "service manages access audit" ON public.portal_access_audit FOR ALL TO service_role USING (true) WITH CHECK (true);
-- One transaction for account, roles, session revocation and invitation replacement.
CREATE OR REPLACE FUNCTION public.manage_portal_user(actor uuid, target uuid, user_email text, user_name text, new_role text, active boolean, sales_level text, invite_hash text DEFAULT NULL, initial_hash text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE result_id uuid; old_user public.sales_users; has_change boolean;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('portal-access-management'));
 IF NOT EXISTS (SELECT 1 FROM public.sales_users WHERE id=actor AND is_active AND portal_role='admin') THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF new_role NOT IN ('admin','sales','purchasing') OR sales_level NOT IN ('sales_rep','sales_manager') OR active IS NULL OR length(trim(user_name)) < 1 OR length(user_name)>120 OR user_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN RAISE EXCEPTION 'INVALID_USER'; END IF;
 IF target=actor AND (new_role<>'admin' OR NOT active) THEN RAISE EXCEPTION 'CANNOT_REMOVE_OWN_ADMIN'; END IF;
 IF target IS NULL THEN
  IF invite_hash IS NULL OR initial_hash IS NULL THEN RAISE EXCEPTION 'INVITATION_REQUIRED'; END IF;
  INSERT INTO public.sales_users(email,full_name,password_hash,is_active,portal_role) VALUES(lower(trim(user_email)),trim(user_name),initial_hash,active,new_role) RETURNING id INTO result_id;
 ELSE
  SELECT * INTO old_user FROM public.sales_users WHERE id=target FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'USER_NOT_FOUND'; END IF;
  IF lower(trim(user_email)) <> old_user.email THEN RAISE EXCEPTION 'EMAIL_IMMUTABLE'; END IF;
  IF old_user.portal_role='admin' AND old_user.is_active AND (new_role<>'admin' OR NOT active) AND NOT EXISTS(SELECT 1 FROM public.sales_users WHERE id<>target AND is_active AND portal_role='admin') THEN RAISE EXCEPTION 'LAST_ADMIN'; END IF;
  UPDATE public.sales_users SET full_name=trim(user_name),portal_role=new_role,is_active=active,session_version=session_version+1 WHERE id=target;
  result_id:=target;
 END IF;
 -- End prior grants without altering historical ownership or activity.
 UPDATE public.sales_user_roles SET valid_to=greatest(now(),valid_from+interval '1 microsecond') WHERE sales_user_id=result_id AND (valid_to IS NULL OR valid_to>now());
 IF new_role IN ('admin','sales') THEN
  INSERT INTO public.sales_user_roles(sales_user_id,role_key,assigned_by_sales_user_id,reason)
  VALUES(result_id,CASE WHEN new_role='admin' THEN 'sales_admin' ELSE sales_level END,actor,'portal_user_management');
 END IF;
 IF invite_hash IS NOT NULL THEN
  UPDATE public.portal_invitations SET expires_at=now() WHERE user_id=result_id AND accepted_at IS NULL;
  INSERT INTO public.portal_invitations(user_id,token_hash,expires_at,created_by) VALUES(result_id,invite_hash,now()+interval '72 hours',actor);
 END IF;
 INSERT INTO public.portal_access_audit(actor_id,target_id,action,details) VALUES(actor,result_id,CASE WHEN invite_hash IS NULL THEN 'access_changed' ELSE 'invitation_created' END,jsonb_build_object('role',new_role,'active',active,'sales_level',sales_level));
 RETURN result_id;
END; $$;
CREATE OR REPLACE FUNCTION public.accept_portal_invitation(invite_hash text, new_password_hash text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE invitation public.portal_invitations;
BEGIN
 SELECT * INTO invitation FROM public.portal_invitations WHERE token_hash=invite_hash AND accepted_at IS NULL AND expires_at>now() FOR UPDATE;
 IF NOT FOUND OR new_password_hash NOT LIKE 'scrypt$%' THEN RAISE EXCEPTION 'INVITATION_INVALID'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.sales_users WHERE id=invitation.user_id AND is_active) THEN RAISE EXCEPTION 'INVITATION_INVALID'; END IF;
 UPDATE public.sales_users SET password_hash=new_password_hash WHERE id=invitation.user_id;
 UPDATE public.portal_invitations SET accepted_at=now() WHERE id=invitation.id;
 INSERT INTO public.portal_access_audit(actor_id,target_id,action) VALUES(invitation.user_id,invitation.user_id,'invitation_accepted');
 RETURN invitation.user_id;
END; $$;
REVOKE ALL ON FUNCTION public.manage_portal_user(uuid,uuid,text,text,text,boolean,text,text,text),public.accept_portal_invitation(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.manage_portal_user(uuid,uuid,text,text,text,boolean,text,text,text),public.accept_portal_invitation(text,text) TO service_role;
COMMIT;
