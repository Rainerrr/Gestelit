-- Close anon/authenticated access to the public schema (Dec 2026 security fix).
--
-- The browser holds the public anon key (NEXT_PUBLIC_SUPABASE_ANON_KEY). Every data read and write in the app goes
-- through server routes with the service role; the browser only opens a Realtime websocket (/status check) and
-- the admin session page had one postgres_changes subscription on status_events as anon. RLS never let anon see a
-- status_events row, so that subscription never delivered anything (the timeline is reloaded by the service-role
-- SSE stream instead, and the subscription is removed from the app in the same release).
--
-- Before this migration anyone holding the anon key could, through PostgREST or pg_graphql:
--   * read 58 views (BINA finance, invoices, debts, supplier aging, sales performance, client directory, ...):
--     views run with their owner's rights, so RLS on the tables underneath never applied;
--   * write through 13 auto-updatable views (stg_bina_*, mart_bina_sales_status, ...) into BINA landing tables;
--   * execute 55 functions, 22 of them SECURITY DEFINER (create_session_atomic, create_status_event_atomic,
--     update_session_quantities_v6, setup_job_item_pipeline, get_jobs_with_stats, ...);
--   * read jobs, job_items, job_item_steps, job_item_progress, wip_balances, status_definitions, active stations
--     ("Anyone can ..." policies), insert jobs, and read/write/delete pipeline_presets and pipeline_preset_steps
--     (their "service role" policies were USING (true) for every role).
-- The same applies to the authenticated role: with the anon key, Supabase Auth sign-up returns such a token.
--
-- What this migration does (service_role and the owner keep everything; nothing in auth/storage/realtime changes):
--   1. Every relation in public (tables, views, materialized views, foreign tables): REVOKE ALL from PUBLIC, anon,
--      authenticated; GRANT ALL to service_role (what it already has on the hosted project).
--   2. Every sequence in public: the same.
--   3. Every function/procedure in public (extension members excluded): REVOKE ALL from PUBLIC, anon,
--      authenticated; GRANT EXECUTE to service_role. Triggers keep firing (EXECUTE is checked when a trigger is
--      created, not when it fires) and service_role calls every RPC exactly as before.
--   4. Policies: the "Anyone can ..." policies are dropped (no browser code reads these tables as anon);
--      pipeline_presets / pipeline_preset_steps get a service_role-only policy instead of USING (true) for all.
--   5. Views: security_invoker = true, so a future accidental grant still meets RLS on the tables underneath.
--      Every view reads only public objects, on which service_role has full rights and BYPASSRLS.
--   6. Default privileges of the migration owner (postgres): new tables, views, sequences and functions in public
--      no longer grant anything to anon/authenticated, and new functions no longer get EXECUTE for PUBLIC.
--      service_role keeps its default grants.
-- Objects whose owner the migration role cannot act for are skipped with a WARNING (anon-check.sql lists any).
-- Idempotent: every step can run again.
BEGIN; SET LOCAL lock_timeout = '5s';

-------------------------------------------------------------------------------------------------------------
-- 1-3. Grants on existing objects.
-------------------------------------------------------------------------------------------------------------
DO $grants$
DECLARE
  obj record;
  skipped text[] := ARRAY[]::text[];
BEGIN
  -- Relations: r table, p partitioned table, v view, m materialized view, f foreign table.
  FOR obj IN
    SELECT c.oid::regclass AS name, c.relowner
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
    ORDER BY 1::text
  LOOP
    IF NOT pg_has_role(current_user, obj.relowner, 'USAGE') THEN skipped := skipped || obj.name::text; CONTINUE; END IF;
    EXECUTE format('REVOKE ALL ON TABLE %s FROM PUBLIC, anon, authenticated', obj.name);
    EXECUTE format('GRANT ALL ON TABLE %s TO service_role', obj.name);
  END LOOP;

  -- Sequences.
  FOR obj IN
    SELECT c.oid::regclass AS name, c.relowner
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'S'
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
    ORDER BY 1::text
  LOOP
    IF NOT pg_has_role(current_user, obj.relowner, 'USAGE') THEN skipped := skipped || obj.name::text; CONTINUE; END IF;
    EXECUTE format('REVOKE ALL ON SEQUENCE %s FROM PUBLIC, anon, authenticated', obj.name);
    EXECUTE format('GRANT ALL ON SEQUENCE %s TO service_role', obj.name);
  END LOOP;

  -- Functions, procedures and aggregates.
  FOR obj IN
    SELECT p.oid::regprocedure AS name, p.proowner AS relowner, p.prokind
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
    ORDER BY 1::text
  LOOP
    IF NOT pg_has_role(current_user, obj.relowner, 'USAGE') THEN skipped := skipped || obj.name::text; CONTINUE; END IF;
    EXECUTE format('REVOKE ALL ON ROUTINE %s FROM PUBLIC, anon, authenticated', obj.name);
    EXECUTE format('GRANT EXECUTE ON ROUTINE %s TO service_role', obj.name);
  END LOOP;

  IF cardinality(skipped) > 0 THEN
    RAISE WARNING 'close_anon_access: % objects owned by a role % cannot act for were skipped: %',
      cardinality(skipped), current_user, array_to_string(skipped, ', ');
  END IF;
END $grants$;

-------------------------------------------------------------------------------------------------------------
-- 4. Policies.
-------------------------------------------------------------------------------------------------------------
-- No browser code reads these tables (all reads go through service-role API routes and SSE streams).
DROP POLICY IF EXISTS "Anyone can create jobs" ON public.jobs;
DROP POLICY IF EXISTS "Anyone can read and create jobs" ON public.jobs;
DROP POLICY IF EXISTS "Anyone can view job items" ON public.job_items;
DROP POLICY IF EXISTS "Anyone can view job item stations" ON public.job_item_steps;
DROP POLICY IF EXISTS "Anyone can view job item progress" ON public.job_item_progress;
DROP POLICY IF EXISTS "Anyone can view wip balances" ON public.wip_balances;
DROP POLICY IF EXISTS "Anyone can read status definitions" ON public.status_definitions;
DROP POLICY IF EXISTS "Anyone can view active stations" ON public.stations;

-- pipeline presets: was FOR ALL TO public USING (true) WITH CHECK (true), i.e. anyone could read, write and delete.
DROP POLICY IF EXISTS "Service role has full access to pipeline_presets" ON public.pipeline_presets;
CREATE POLICY "Service role has full access to pipeline_presets" ON public.pipeline_presets
  FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Service role has full access to pipeline_preset_steps" ON public.pipeline_preset_steps;
CREATE POLICY "Service role has full access to pipeline_preset_steps" ON public.pipeline_preset_steps
  FOR ALL TO service_role USING (true) WITH CHECK (true);

-------------------------------------------------------------------------------------------------------------
-- 5. Views check RLS as the caller (materialized views cannot; their grants are revoked above).
-------------------------------------------------------------------------------------------------------------
DO $invoker$
DECLARE
  obj record;
BEGIN
  FOR obj IN
    SELECT c.oid::regclass AS name
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'v'
      AND pg_has_role(current_user, c.relowner, 'USAGE')
      AND NOT COALESCE(c.reloptions @> ARRAY['security_invoker=true'], false)
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
    ORDER BY 1::text
  LOOP
    EXECUTE format('ALTER VIEW %s SET (security_invoker = true)', obj.name);
  END LOOP;
END $invoker$;

-------------------------------------------------------------------------------------------------------------
-- 6. Future objects created by the migration owner.
-------------------------------------------------------------------------------------------------------------
-- On the hosted project the owner is postgres; its defaults granted ALL on new tables, sequences and functions
-- in public to anon and authenticated. PUBLIC's EXECUTE on new functions is a global (not per-schema) default,
-- so it is revoked without IN SCHEMA: only functions postgres creates from now on are affected, and service_role
-- keeps its per-schema EXECUTE default in public.
DO $defaults$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') AND pg_has_role(current_user, 'postgres', 'USAGE') THEN
    ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
    ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO service_role;
    ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;
    ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO service_role;
  ELSE
    RAISE WARNING 'close_anon_access: % cannot alter the default privileges of postgres', current_user;
  END IF;
END $defaults$;

COMMIT;
NOTIFY pgrst, 'reload schema';
