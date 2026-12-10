-- AI table artifacts (meeting 9 Dec 2026, B5 + A5): an AI answer can carry a table with a
-- "הורדה ל-Excel" button. The model never supplies the numbers: the server stores the CLOSED spec
-- it ran (purchase lines or sales activity), and the download route re-runs that spec against the
-- database for the same signed-in user. Rows expire after 24 hours; nothing here holds row data.
-- Only the server touches this table (service role), always with the user id from the session.
-- RLS on with no anon/authenticated access, like ai_memory_pages. Additive and idempotent.
BEGIN;

CREATE TABLE IF NOT EXISTS public.ai_table_exports (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id  uuid NOT NULL REFERENCES public.sales_users(id) ON DELETE CASCADE,
  kind           text NOT NULL CHECK (kind IN ('purchase_table', 'sales_activity')),
  spec           jsonb NOT NULL CHECK (jsonb_typeof(spec) = 'object' AND octet_length(spec::text) <= 16000),
  spec_hash      text NOT NULL CHECK (spec_hash ~ '^[0-9a-f]{64}$'),
  created_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  CONSTRAINT ai_table_exports_expiry CHECK (expires_at > created_at AND expires_at <= created_at + interval '7 days')
);
CREATE INDEX IF NOT EXISTS ai_table_exports_owner_hash ON public.ai_table_exports (owner_user_id, spec_hash, expires_at DESC);
CREATE INDEX IF NOT EXISTS ai_table_exports_expires ON public.ai_table_exports (expires_at);

ALTER TABLE public.ai_table_exports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_table_exports FROM anon, authenticated;
GRANT ALL ON public.ai_table_exports TO service_role;
DROP POLICY IF EXISTS "service manages ai table exports" ON public.ai_table_exports;
CREATE POLICY "service manages ai table exports" ON public.ai_table_exports FOR ALL TO service_role USING (true) WITH CHECK (true);

COMMENT ON TABLE public.ai_table_exports IS
  'Closed specs behind AI chat table artifacts (B5/A5). Re-run on download for the owner; expire after 24h. No row data.';

COMMIT;
