-- Per-user AI memory ("tell the AI and it will remember", meeting 8 Dec 2026, 53:15-53:39).
-- Modelled on Shraga's notebook (ANEK): each portal user (sales_users.id) has a small Obsidian-style vault of
-- Markdown pages: "About me", customers, suppliers, papers, products, people, topics, rules and preferences.
-- Pages link with [[Title]] / [[Title|shown]]; the parsed link targets are kept so a page shows its backlinks and
-- the graph can be drawn. Writes are audited in ai_memory_events (chat, the "הזיכרון שלי" screen, WhatsApp).
-- Only the server reads these tables (service role), always with the signed-in user's id from the session,
-- never an id supplied by the model or the browser. RLS on, no anon/authenticated access. Additive only.
BEGIN;

CREATE TABLE IF NOT EXISTS public.ai_memory_pages (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES public.sales_users(id) ON DELETE CASCADE,
  title       text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 120),
  slug        text NOT NULL CHECK (slug ~ '^[^[:space:]]{1,100}$'),
  kind        text NOT NULL DEFAULT 'topic'
              CHECK (kind IN ('about_me','customer','supplier','paper','product','person','topic','rule','preference')),
  body        text NOT NULL DEFAULT '' CHECK (length(body) <= 8000),
  pinned      boolean NOT NULL DEFAULT false,
  -- what the page is about in the business data, when known: 'customer:<code>', 'supplier:<code>', 'item:<code>'
  ref         text CHECK (ref IS NULL OR length(ref) <= 120),
  -- other names it goes by (Hebrew/English name, customer or supplier code), so either finds the page
  aliases     text[] NOT NULL DEFAULT '{}',
  -- link targets as written ([[Title]]) and their slugs (backlinks are found by slug)
  links       text[] NOT NULL DEFAULT '{}',
  link_slugs  text[] NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_memory_pages_user_slug UNIQUE (user_id, slug)
);
CREATE INDEX IF NOT EXISTS ai_memory_pages_user_updated ON public.ai_memory_pages (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS ai_memory_pages_link_slugs ON public.ai_memory_pages USING gin (link_slugs);

CREATE TABLE IF NOT EXISTS public.ai_memory_events (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES public.sales_users(id) ON DELETE CASCADE,
  page_id     uuid REFERENCES public.ai_memory_pages(id) ON DELETE SET NULL,
  page_title  text,
  action      text NOT NULL CHECK (action IN ('create','replace','append','update','rename','delete','wipe')),
  source      text NOT NULL CHECK (source IN ('chat','ui','whatsapp')),
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_memory_events_user_at ON public.ai_memory_events (user_id, at DESC);

ALTER TABLE public.ai_memory_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_memory_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_memory_pages, public.ai_memory_events FROM anon, authenticated;
GRANT ALL ON public.ai_memory_pages, public.ai_memory_events TO service_role;
DROP POLICY IF EXISTS "service manages ai memory pages" ON public.ai_memory_pages;
DROP POLICY IF EXISTS "service manages ai memory events" ON public.ai_memory_events;
CREATE POLICY "service manages ai memory pages" ON public.ai_memory_pages FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "service manages ai memory events" ON public.ai_memory_events FOR ALL TO service_role USING (true) WITH CHECK (true);

COMMIT;
