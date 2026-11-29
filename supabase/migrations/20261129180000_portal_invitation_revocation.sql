-- Password changes revoke unused recovery links as well as active sessions.
CREATE OR REPLACE FUNCTION public.portal_revoke_changed_access() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF NEW.password_hash IS DISTINCT FROM OLD.password_hash OR NEW.portal_role IS DISTINCT FROM OLD.portal_role OR NEW.is_active IS DISTINCT FROM OLD.is_active THEN
   NEW.session_version := OLD.session_version + 1;
 END IF;
 IF NEW.password_hash IS DISTINCT FROM OLD.password_hash OR NOT NEW.is_active THEN
   UPDATE public.portal_invitations SET expires_at=now() WHERE user_id=NEW.id AND accepted_at IS NULL AND expires_at>now();
 END IF;
 RETURN NEW;
END; $$;
