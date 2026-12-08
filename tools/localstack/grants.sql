-- Local stack only. Applied by up.sh after tools/migcheck.sh builds the database.
--
-- migcheck applies the schema dump and migrations as supabase_admin, so the hosted
-- project's default privileges (ALTER DEFAULT PRIVILEGES FOR ROLE postgres ...) never
-- fire and service_role ends up without table grants. On the hosted project
-- service_role always has full access (no migration revokes from it), and every
-- server-side query in this app uses the service key. Restore exactly that.
--
-- anon/authenticated are left as the migrations set them: stricter than hosted,
-- which is the safe direction (the app reads data only through the service key).
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;
NOTIFY pgrst, 'reload schema';
