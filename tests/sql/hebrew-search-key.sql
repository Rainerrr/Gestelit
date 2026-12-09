-- Parity fixture for the Hebrew-tolerant search key.
-- The SAME pairs are asserted against lib/search/hebrew.ts heSearchKey by tests/unit/hebrew-search.test.ts
-- (it parses the VALUES list below), and against public.he_search_key here, so SQL and TS can never drift.
-- Format of each row (keep it, the unit test parses it): (<input literal>, <expected key literal>)
-- Usage (local throwaway DB only, never production):
--   docker --context colima exec -i -e PGPASSWORD=postgres gestelit-migcheck-db \
--     psql -U supabase_admin -h localhost -d <db> -v ON_ERROR_STOP=1 < tests/sql/hebrew-search-key.sql
BEGIN;
DO $$
DECLARE r record; n integer := 0; bad integer := 0;
BEGIN
  FOR r IN SELECT * FROM (VALUES
  ('תיאטרון הבמה', 'תאטרנהבמה'), -- full and defective spelling: same key
  ('תאטרון הבמה', 'תאטרנהבמה'),
  ('הבימה', 'הבמה'),
  ('הבמה', 'הבמה'),
  ('תיאטרון', 'תאטרנ'),
  ('תאטרון', 'תאטרנ'),
  ('וייצמן', 'צמנ'), -- double yod, leading vav
  ('ויצמן', 'צמנ'),
  ('נוף-ירוק', 'נפרק'), -- hyphen
  ('נוף ירוק', 'נפרק'), -- space
  ('נוףירוק', 'נפרק'), -- joined
  (U&'נוף\05BEירוק', 'נפרק'), -- maqaf
  ('דפוס כהן בע"מ', 'דפסכהנבעמ'), -- ASCII double quote
  ('דפוס כהן בע״מ', 'דפסכהנבעמ'), -- gershayim
  ('צ''יפס', 'צפס'), -- apostrophe
  ('צ׳יפס', 'צפס'), -- geresh
  (U&'ש\05C1\05B8ל\05B9ום', 'שלמ'), -- niqqud
  (U&'ב\05BC\05B0ר\05B5\0591אשית', 'בראשת'), -- points and cantillation
  ('91025', '91025'), -- PKA number
  ('פק"ע 91025', 'פקע91025'),
  ('ABC Print Ltd.', 'abcprintltd'), -- Latin lower-cased, dot dropped
  ('Gestelit (2026)', 'gestelit2026'), -- parentheses
  (U&'\2018single\2019', 'single'), -- curly single quotes
  (U&'\201Cdouble\201D', 'double'), -- curly double quotes
  (U&'A\2013B \2014 C', 'abc'), -- en and em dash
  (U&'x\2212y', 'xy'), -- minus sign
  ('`back`', 'back'), -- backtick
  (U&'ג\00B4ורג\00B4', 'גרג'), -- acute accent as geresh
  (U&'א\0009ב\000Aג\000D\000A', 'אבג'), -- tab, newline, CR
  (U&'מחסן\00A0ראשי', 'מחסנראש'), -- no-break space
  (U&'\200Fלקוח\200E', 'לקח'), -- RLM/LRM
  (U&'\FEFFספק\200B', 'ספק'), -- BOM and zero-width space
  (U&'\202Bעברית\202C', 'עברת'), -- bidi embedding
  ('ךםןףץ', 'כמנפצ'), -- all final letters
  ('מלך', 'מלכ'),
  ('ארץ', 'ארצ'),
  ('יוסי', 'ס'), -- only one letter left
  ('וו', ''), -- empty key
  ('', ''), -- empty
  ('KIT-100/A', 'kit100/a'), -- slash kept
  ('קו.אופ', 'קאפ'), -- dot
  ('מפעל (צפון)', 'מפעלצפנ'),
  ('Print הבימה 7', 'printהבמה7'), -- mixed
  ('א,ב,ג', 'אבג'), -- commas
  (U&'\00C9COLE', U&'\00C9cole'), -- only ASCII is lower-cased
  ('100%_x', '100%_x') -- LIKE wildcards are kept in the key
  ) AS t(input, expected) LOOP
    n := n + 1;
    IF public.he_search_key(r.input) IS DISTINCT FROM r.expected THEN
      bad := bad + 1;
      RAISE WARNING 'he_search_key(%) = % (expected %)', r.input, public.he_search_key(r.input), r.expected;
    END IF;
  END LOOP;
  IF bad > 0 THEN RAISE EXCEPTION 'he_search_key parity: % of % cases differ', bad, n; END IF;
  IF public.he_search_key(NULL) IS NOT NULL THEN RAISE EXCEPTION 'he_search_key(NULL) must be NULL'; END IF;
  -- Containment helper: tolerant both ways, never matches on a key shorter than 2.
  IF NOT public.he_key_contains('תיאטרון הבמה', 'הבימה') THEN RAISE EXCEPTION 'he_key_contains full/defective'; END IF;
  IF NOT public.he_key_contains('תאטרון הבימה', 'תיאטרון') THEN RAISE EXCEPTION 'he_key_contains reverse'; END IF;
  IF public.he_key_contains('יוסי כהן', 'יו') THEN RAISE EXCEPTION 'he_key_contains must ignore an empty key'; END IF;
  IF public.he_key_contains(NULL, 'הבמה') THEN RAISE EXCEPTION 'he_key_contains(NULL haystack)'; END IF;
  -- The PostgREST computed fields the app filters by exist and use the key.
  IF to_regprocedure('public.customer_name_search_key(public.mart_sales_job_status)') IS NULL
     OR to_regprocedure('public.supplier_name_search_key(public.mart_bina_purchase_flow)') IS NULL
     OR to_regprocedure('public.full_name_search_key(public.workers)') IS NULL THEN
    RAISE EXCEPTION 'search_key computed fields missing';
  END IF;
  RAISE NOTICE 'he_search_key parity: % cases OK', n;
END $$;
ROLLBACK;
