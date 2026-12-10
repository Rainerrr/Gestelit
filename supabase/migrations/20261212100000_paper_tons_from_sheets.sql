-- Paper screen: tons from sheets, ₪ for an empty BINA currency, and a fast set-based query.
-- Production check (10 Dec 2026, read-only): over 5 years 6,663 of 6,670 paper lines have no unit, because
-- BINA does not store one on supplier-invoice lines (Yehida is "" or "0"), and 6,602 have no currency
-- (Matbea and MatbeaMatah both empty on local purchases). Every ton and ₪-per-ton cell read "—".
--   * Tons for sheet paper: Kamut is the sheet count (open question to the client: true for every paper item?).
--     Sheet size (cm) and grammage come from the structured item code NNN.GGG.WWW.HHH (500.080.090.064 =
--     80 g/m², 90 × 64 cm), else from the item name ("64*90", "70X100", "משקל 80", "115 גר", the number
--     after the size or at the end). Bounds: 30-600 g/m², 10-200 cm. tons = sheets × w/100 × h/100 × gsm / 1e6.
--     A ton or kg unit still wins. Every line says how it got its tons: tons_source 'unit' | 'sheets' | null.
--     The catalog keeps the parsed values (gsm, sheet_w_cm, sheet_h_cm), and a hand-entered value wins.
--   * Currency: an empty line currency with an empty header currency (the view's 'UNKNOWN') is BINA's local
--     default, so the paper function reports it as 'ILS' and counts it (currencyAssumedLines) for the footnote.
--     Explicit shekel spellings (ש"ח, NIS, ₪) also read 'ILS'. The shared view keeps 'UNKNOWN' for other screens.
--   * Speed: reads mart_procurement_invoice_lines_mat (not the slow view), joins the catalog, and classifies the
--     remaining distinct items with ONE set-based rule join (paper_classify_items) instead of a LATERAL
--     paper_rule_for() call per invoice line. refresh_procurement_invoice_lines() now also refreshes the
--     catalog after each BINA sync, so new paper items land in the catalog (a failure there never fails the sync).
--   * Classification (production coverage check, 10 Dec): the most bought paper items have structured codes and
--     names with no paper word ("מט 64*90 157 קצר", 310.157.090.064), so no rule matched them. Rules may now be
--     regular expressions (match_kind 'regex'): a structured code NNN.GGG.WWW.HHH is paper, its family from the
--     prefix (300 כרומו מבריק, 310 כרומו מט, 500 נטול עץ, 510 צילום/פרימיום, 650 קראפט; any other prefix: the
--     name rules, else נייר אחר). Excluded: packaging boxes and shipping cartons ("קרטון מס. 1", "קרטון 4A"),
--     offset plates, varnish, paper cups, blanket packing, outsourcing lines (code "עבודות חוץ").
--     נ"ע (נטול עץ, woodfree) in a name is paper.
--   * Suspect lines: a sheet-derived line in ₪ with an amount > 0 whose implied price is below ₪1,000/t or above
--     ₪50,000/t keeps its ₪ in the totals but is left out of tons and ₪/t (tons_source 'suspect', counted in
--     tonsSuspectLines): Kamut is probably not a sheet count there (reams, packs, kg) or the size is wrong.
--   * No-price lines: a line with tons and an amount of 0 or none (the sheets arrived, the line carries no price)
--     keeps its tons but is left out of ₪/t: rows[].priced_tons holds the tons of the priced lines only, and
--     coverage.tonsNoPriceLines counts the others.
-- get_paper_analysis_v1 keeps its signature and JSON shape and only adds fields:
--   rows[].tons_source ('unit' | 'sheets' | 'suspect' | null), rows[].sheets, rows[].suspect_tons,
--   rows[].priced_tons, rows[].no_price_lines, rows[].currency_assumed_lines;
--   items[].sheet_w_cm/sheet_h_cm/no_tons_lines/suspect_lines;
--   coverage.tonsFromUnitLines/tonsFromSheetsLines/tonsSuspectLines/tonsNoPriceLines/tonsMissingLines/currencyAssumedLines.
-- Idempotent: ADD COLUMN IF NOT EXISTS, constraint dropped before it is added, rules ON CONFLICT DO NOTHING,
-- CREATE OR REPLACE for every function.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '120s';

DO $guard$ BEGIN
  IF to_regclass('public.mart_procurement_invoice_lines_mat') IS NULL THEN
    RAISE EXCEPTION 'apply 20261211120000_procurement_invoice_lines_store first (stored procurement lines)';
  END IF;
END $guard$;

-- 1. Sheet size on the catalog (cm). The existing gsm column holds the grammage.
ALTER TABLE public.paper_item_catalog ADD COLUMN IF NOT EXISTS sheet_w_cm numeric(6,1);
ALTER TABLE public.paper_item_catalog ADD COLUMN IF NOT EXISTS sheet_h_cm numeric(6,1);
ALTER TABLE public.paper_item_catalog DROP CONSTRAINT IF EXISTS paper_item_catalog_sheet_size_check;
ALTER TABLE public.paper_item_catalog ADD CONSTRAINT paper_item_catalog_sheet_size_check
  CHECK ((sheet_w_cm IS NULL OR sheet_w_cm BETWEEN 10 AND 200) AND (sheet_h_cm IS NULL OR sheet_h_cm BETWEEN 10 AND 200));
COMMENT ON COLUMN public.paper_item_catalog.sheet_w_cm IS 'Sheet width in cm (from the item code, else the name; a hand-entered value wins). Tons = sheets × w × h × gsm.';
COMMENT ON COLUMN public.paper_item_catalog.sheet_h_cm IS 'Sheet height in cm (from the item code, else the name; a hand-entered value wins).';

-- 2. Rules. match_kind 'regex' (case-insensitive, ~*): the CHECK compiles the pattern, so a broken regex is
--    rejected on insert instead of failing the paper screen. Every CHECK on match_kind is replaced by one list.
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.paper_item_rules'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%match_kind%'
  LOOP
    EXECUTE format('ALTER TABLE public.paper_item_rules DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE public.paper_item_rules ADD CONSTRAINT paper_item_rules_match_kind_check
  CHECK (match_kind IN ('prefix', 'contains', 'regex') AND (match_kind <> 'regex' OR ('' ~* pattern) IS NOT NULL));

-- Exclusions first (priority 10), then the code families (40, ahead of every name rule), the name rules
-- (50-95), and any other structured code last (96, so a name rule still names its family).
INSERT INTO public.paper_item_rules (match_field, match_kind, pattern, paper_type, finish, is_paper, priority, note) VALUES
 ('item_code','prefix','עבודות חוץ','לא נייר הדפסה',NULL,false,10,'עבודות חוץ: הוראות לספק, לא נייר'),
 ('item_code','prefix','print.לוחות','לא נייר הדפסה',NULL,false,10,'לוחות הדפסה'),
 ('item_name','contains','לוחות אופסט','לא נייר הדפסה',NULL,false,10,'לוחות הדפסה'),
 ('item_name','prefix','לכה ','לא נייר הדפסה',NULL,false,10,'לכה'),
 ('item_name','contains',' לכה ','לא נייר הדפסה',NULL,false,10,'לכה'),
 ('item_name','contains','varnish','לא נייר הדפסה',NULL,false,10,'לכה'),
 ('item_name','contains','כוסות','לא נייר הדפסה',NULL,false,10,'כוסות נייר'),
 ('item_name','contains','בלנקט','לא נייר הדפסה',NULL,false,10,'מילוי לבלנקט'),
 ('item_name','contains','blanket','לא נייר הדפסה',NULL,false,10,'מילוי לבלנקט'),
 ('item_name','contains','קרטון מס.','לא נייר הדפסה',NULL,false,10,'קרטוני משלוח'),
 ('item_name','contains','קרטון מס ','לא נייר הדפסה',NULL,false,10,'קרטוני משלוח'),
 ('item_name','contains','קרטון 4a','לא נייר הדפסה',NULL,false,10,'קרטוני משלוח'),
 ('item_name','contains','קרטון מאסטר','לא נייר הדפסה',NULL,false,10,'קרטוני משלוח'),
 ('item_name','contains','הדבקת','לא נייר הדפסה',NULL,false,10,'עבודת הדבקה'),
 ('item_code','regex','^300\.\d{3}\.\d{3}\.\d{3}$','כרומו מבריק','מבריק',true,40,'קוד מובנה 300 = מבריק'),
 ('item_code','regex','^310\.\d{3}\.\d{3}\.\d{3}$','כרומו מט','מט',true,40,'קוד מובנה 310 = מט'),
 ('item_code','regex','^500\.\d{3}\.\d{3}\.\d{3}$','נטול עץ',NULL,true,40,'קוד מובנה 500 = נטול עץ'),
 ('item_code','regex','^510\.\d{3}\.\d{3}\.\d{3}$','צילום/פרימיום',NULL,true,40,'קוד מובנה 510 = צילום/פרימיום'),
 ('item_code','regex','^650\.\d{3}\.\d{3}\.\d{3}$','קראפט',NULL,true,40,'קוד מובנה 650 = קראפט'),
 ('item_code','regex','^\d{3}\.\d{3}\.\d{3}\.\d{3}$','נייר אחר',NULL,true,96,'קוד מובנה (משפחה.משקל.רוחב.גובה) = נייר'),
 ('item_name','contains','קופסא קרטון','לא נייר הדפסה',NULL,false,10,'קופסאות אריזה'),
 ('item_name','contains','קופסה קרטון','לא נייר הדפסה',NULL,false,10,'קופסאות אריזה'),
 ('item_name','contains','קופסת קרטון','לא נייר הדפסה',NULL,false,10,'קופסאות אריזה'),
 ('item_name','contains','קופסאות קרטון','לא נייר הדפסה',NULL,false,10,'קופסאות אריזה'),
 ('item_name','contains','קרטון אריזה','לא נייר הדפסה',NULL,false,10,'קרטוני אריזה'),
 ('item_name','contains','קרטוני אריזה','לא נייר הדפסה',NULL,false,10,'קרטוני אריזה'),
 ('item_name','contains','ארגז','לא נייר הדפסה',NULL,false,10,'ארגזים'),
 ('item_name','contains','נ"ע','נטול עץ',NULL,true,70,'נ"ע = נטול עץ; לאישור'),
 ('item_name','contains','נ״ע','נטול עץ',NULL,true,70,'נ"ע = נטול עץ; לאישור'),
 ('item_name','prefix','נע ','נטול עץ',NULL,true,70,'נ"ע = נטול עץ (כך בחשבוניות נייר חדרה); לאישור'),
 ('item_name','contains',' נע ','נטול עץ',NULL,true,70,'נ"ע = נטול עץ; לאישור')
ON CONFLICT (match_field, match_kind, pattern) DO NOTHING;

-- 3. Grammage and sheet size of one item. TypeScript twin: lib/paper/sheet-spec.ts (same cases, tested).
--    Code first: NNN.GGG.WWW.HHH. Then the name: size "64*90" / "70X100" / "70 × 100" (not a 3-D box size
--    "33*22*31"); gsm "משקל 80" (not "משקל 25 ק"ג"), "115 גר" / "115gsm", the number right after the size,
--    or the last number of the name. Out of bounds = not found. spec_source: 'code' | 'name' | 'code+name'.
CREATE OR REPLACE FUNCTION public.paper_sheet_spec(code text, name text)
RETURNS TABLE (gsm integer, sheet_w_cm numeric, sheet_h_cm numeric, spec_source text)
LANGUAGE sql IMMUTABLE PARALLEL SAFE ROWS 1 SET search_path = public, pg_catalog AS $$
WITH src AS (
  SELECT regexp_match(btrim(COALESCE(code, '')), '^\d{3}\.(\d{3})\.(\d{3})\.(\d{3})$') AS c,
         btrim(regexp_replace(lower(COALESCE(name, '')), '\s+', ' ', 'g')) AS n
), size_re AS (
  -- A 2-D size not preceded by a digit or separator and not followed by a third dimension.
  SELECT s.*, regexp_match(s.n, '(?:^|[^0-9.,x×*х])(\d{2,3}(?:[.,]\d{1,2})?) ?[x×*х] ?(\d{2,3}(?:[.,]\d{1,2})?)(?![0-9]|[.,]\d| ?[x×*х] ?\d)') AS sz,
         regexp_replace(s.n, '\d{2,3}(?:[.,]\d{1,2})? ?[x×*х] ?\d{2,3}(?:[.,]\d{1,2})?(?: ?[x×*х] ?\d{2,3}(?:[.,]\d{1,2})?)*', ' § ', 'g') AS n_nosize
  FROM src s
), parts AS (
  SELECT
    CASE WHEN c IS NOT NULL AND c[1]::int BETWEEN 30 AND 600 THEN c[1]::int END AS code_gsm,
    CASE WHEN c IS NOT NULL AND c[2]::int BETWEEN 10 AND 200 AND c[3]::int BETWEEN 10 AND 200 THEN c[2]::numeric END AS code_w,
    CASE WHEN c IS NOT NULL AND c[2]::int BETWEEN 10 AND 200 AND c[3]::int BETWEEN 10 AND 200 THEN c[3]::numeric END AS code_h,
    replace(sz[1], ',', '.')::numeric AS name_w,
    replace(sz[2], ',', '.')::numeric AS name_h,
    COALESCE(
      (regexp_match(n, 'משקל ?:? ?(\d{2,3})(?![0-9]| ?(?:ק"ג|ק״ג|קג|קילו|kg))'))[1],
      (regexp_match(n, '(?:^|[^0-9.,])(\d{2,3}) ?(?:גר|gsm|gr|g(?![a-z]))'))[1],
      (regexp_match(n_nosize, '§ *(\d{2,3})(?![0-9.,]| ?(?:ק"ג|ק״ג|קג|קילו|kg|מ"מ|מ״מ|ממ|מיקרון|מטר|ס"מ|ס״מ|סמ|cm|mm|יח|%))'))[1],
      (regexp_match(n_nosize, '(?:^| )(\d{2,3})$'))[1]
    )::int AS name_gsm
  FROM size_re
), bounded AS (
  SELECT code_gsm, code_w, code_h,
    CASE WHEN name_gsm BETWEEN 30 AND 600 THEN name_gsm END AS name_gsm,
    CASE WHEN name_w BETWEEN 10 AND 200 AND name_h BETWEEN 10 AND 200 THEN name_w END AS name_w,
    CASE WHEN name_w BETWEEN 10 AND 200 AND name_h BETWEEN 10 AND 200 THEN name_h END AS name_h
  FROM parts
)
SELECT COALESCE(code_gsm, name_gsm),
  COALESCE(code_w, name_w),
  COALESCE(code_h, name_h),
  CASE
    WHEN COALESCE(code_gsm, name_gsm) IS NULL AND COALESCE(code_w, name_w) IS NULL THEN NULL
    WHEN (code_gsm IS NOT NULL OR name_gsm IS NULL) AND (code_w IS NOT NULL OR name_w IS NULL) THEN 'code'
    WHEN code_gsm IS NULL AND code_w IS NULL THEN 'name'
    ELSE 'code+name' END
FROM bounded
$$;

-- 4. Set-based classification: the best active rule (lowest priority, then id) for each (code, name) pair, in
--    ONE join of the distinct items against the rules. Items that match no rule are not returned (not paper).
--    Same matching as paper_rule_for(); called once per query, never once per invoice line.
CREATE OR REPLACE FUNCTION public.paper_classify_items(codes text[], names text[])
RETURNS TABLE (item_code text, item_name text, rule_id integer, paper_type text, finish text, is_paper boolean)
LANGUAGE sql STABLE ROWS 500 SET search_path = public, pg_catalog AS $$
  SELECT DISTINCT ON (i.ord) i.code, i.name, r.id, r.paper_type, r.finish, r.is_paper
  FROM unnest(codes, names) WITH ORDINALITY AS i(code, name, ord)
  CROSS JOIN LATERAL (SELECT lower(btrim(COALESCE(i.code, ''))) AS lc, lower(COALESCE(i.name, '')) AS ln) k
  JOIN public.paper_item_rules r ON r.is_active AND (
    (r.match_field = 'item_code' AND r.match_kind = 'prefix' AND left(k.lc, length(r.pattern)) = lower(r.pattern)) OR
    (r.match_field = 'item_code' AND r.match_kind = 'contains' AND strpos(k.lc, lower(r.pattern)) > 0) OR
    (r.match_field = 'item_code' AND r.match_kind = 'regex' AND k.lc ~* r.pattern) OR
    (r.match_field = 'item_name' AND r.match_kind = 'prefix' AND left(k.ln, length(r.pattern)) = lower(r.pattern)) OR
    (r.match_field = 'item_name' AND r.match_kind = 'contains' AND strpos(k.ln, lower(r.pattern)) > 0) OR
    (r.match_field = 'item_name' AND r.match_kind = 'regex' AND k.ln ~* r.pattern))
  ORDER BY i.ord, r.priority, r.id
$$;

-- The one-item lookup (kept for callers and ad-hoc checks) learns the regex rules too.
CREATE OR REPLACE FUNCTION public.paper_rule_for(code text, name text)
RETURNS public.paper_item_rules LANGUAGE sql STABLE SET search_path = public, pg_catalog AS $$
  SELECT r.* FROM public.paper_item_rules r
  WHERE r.is_active AND (
    (r.match_field = 'item_code' AND r.match_kind = 'prefix' AND lower(btrim(COALESCE(code,''))) LIKE lower(r.pattern) || '%') OR
    (r.match_field = 'item_code' AND r.match_kind = 'contains' AND strpos(lower(COALESCE(code,'')), lower(r.pattern)) > 0) OR
    (r.match_field = 'item_code' AND r.match_kind = 'regex' AND btrim(COALESCE(code,'')) ~* r.pattern) OR
    (r.match_field = 'item_name' AND r.match_kind = 'prefix' AND lower(COALESCE(name,'')) LIKE lower(r.pattern) || '%') OR
    (r.match_field = 'item_name' AND r.match_kind = 'contains' AND strpos(lower(COALESCE(name,'')), lower(r.pattern)) > 0) OR
    (r.match_field = 'item_name' AND r.match_kind = 'regex' AND COALESCE(name,'') ~* r.pattern))
  ORDER BY r.priority, r.id LIMIT 1
$$;

-- 5. Catalog refresh: reads the stored lines, classifies set-based, keeps parsed grammage and sheet size.
--    Never overwrites a classification (a confirmed or hand-edited row is kept); only fills an empty
--    gsm / sheet size / size text on a paper row.
CREATE OR REPLACE FUNCTION public.refresh_paper_item_catalog()
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_catalog AS $$
DECLARE added integer;
BEGIN
  WITH items AS (
    SELECT btrim(item_code) AS item_code, max(item_name) AS item_name
    FROM public.mart_procurement_invoice_lines_mat
    WHERE NULLIF(NULLIF(btrim(item_code), ''), '_') IS NOT NULL
    GROUP BY btrim(item_code)
  ), new_items AS (
    SELECT i.* FROM items i WHERE NOT EXISTS (SELECT 1 FROM public.paper_item_catalog c WHERE c.item_code = i.item_code)
  )
  INSERT INTO public.paper_item_catalog (item_code, item_name, paper_type, gsm, sheet_w_cm, sheet_h_cm, size, finish, is_paper, source, rule_id, needs_confirmation)
  SELECT k.item_code, COALESCE(k.item_name, ''), k.paper_type, s.gsm, s.sheet_w_cm, s.sheet_h_cm,
    CASE WHEN s.sheet_w_cm IS NOT NULL THEN trim_scale(s.sheet_w_cm)::text || '×' || trim_scale(s.sheet_h_cm)::text END,
    k.finish, k.is_paper, 'pattern', k.rule_id, true
  FROM public.paper_classify_items(ARRAY(SELECT item_code FROM new_items ORDER BY item_code), ARRAY(SELECT item_name FROM new_items ORDER BY item_code)) k
  LEFT JOIN LATERAL (SELECT * FROM public.paper_sheet_spec(k.item_code, k.item_name) WHERE k.is_paper) s ON true
  ON CONFLICT (item_code) DO NOTHING;
  GET DIAGNOSTICS added = ROW_COUNT;

  UPDATE public.paper_item_catalog c SET
    gsm = COALESCE(c.gsm, s.gsm),
    sheet_w_cm = COALESCE(c.sheet_w_cm, s.sheet_w_cm),
    sheet_h_cm = COALESCE(c.sheet_h_cm, s.sheet_h_cm),
    size = COALESCE(c.size, CASE WHEN s.sheet_w_cm IS NOT NULL THEN trim_scale(s.sheet_w_cm)::text || '×' || trim_scale(s.sheet_h_cm)::text END)
  FROM public.paper_item_catalog src
  CROSS JOIN LATERAL public.paper_sheet_spec(src.item_code, src.item_name) s
  WHERE c.item_code = src.item_code AND c.is_paper
    AND ((c.gsm IS NULL AND s.gsm IS NOT NULL) OR (c.sheet_w_cm IS NULL AND c.sheet_h_cm IS NULL AND s.sheet_w_cm IS NOT NULL));
  RETURN added;
END $$;

-- 6. One-time re-classification of unconfirmed rows the seeding guessed, against today's rules (boxes out,
--    נ"ע in). Confirmed or hand-edited rows (source 'manual', confirmed_at set) are never touched.
WITH pending AS (
  SELECT item_code, item_name FROM public.paper_item_catalog
  WHERE source = 'pattern' AND confirmed_at IS NULL AND needs_confirmation
), best AS (
  SELECT * FROM public.paper_classify_items(ARRAY(SELECT item_code FROM pending ORDER BY item_code), ARRAY(SELECT item_name FROM pending ORDER BY item_code))
)
UPDATE public.paper_item_catalog c
SET paper_type = b.paper_type, finish = b.finish, is_paper = b.is_paper, rule_id = b.rule_id
FROM best b
WHERE c.item_code = b.item_code AND c.source = 'pattern' AND c.confirmed_at IS NULL AND c.needs_confirmation
  AND c.rule_id IS DISTINCT FROM b.rule_id;

SELECT public.refresh_paper_item_catalog();

-- 7. The paper analysis. Same signature and JSON shape as before, plus the tons source and currency fields.
CREATE OR REPLACE FUNCTION public.get_paper_analysis_v1(date_from date, date_to date, paper_type_filter text DEFAULT '')
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_catalog SET statement_timeout = '15s' AS $$
WITH matched AS MATERIALIZED (
  SELECT m.bina_id, COALESCE(btrim(m.item_code), '') AS item_code, COALESCE(m.item_name, '') AS item_name, m.unit,
    m.quantity, m.unit_price, m.line_amount, m.currency, m.supplier_code, m.supplier_name, m.invoice_no, m.work_year,
    m.invoice_at, m.synced_at
  FROM public.mart_procurement_invoice_lines_mat m
  WHERE m.invoice_at >= date_from AND m.invoice_at < date_to + 1
    AND date_from <= date_to AND date_to - date_from <= 3660
    AND (NULLIF(NULLIF(btrim(m.item_code), ''), '_') IS NOT NULL
      OR COALESCE(m.quantity, 0) <> 0 OR COALESCE(m.unit_price, 0) <> 0 OR COALESCE(m.line_amount, 0) <> 0)
), loose AS MATERIALIZED (
  -- Distinct items with no catalog row (new since the last refresh, blank codes, or matching no rule).
  SELECT DISTINCT m.item_code, m.item_name FROM matched m
  WHERE NOT EXISTS (SELECT 1 FROM public.paper_item_catalog c WHERE c.item_code = m.item_code)
), loose_class AS MATERIALIZED (
  SELECT k.item_code, k.item_name, k.paper_type, k.is_paper, s.gsm, s.sheet_w_cm, s.sheet_h_cm
  FROM public.paper_classify_items(ARRAY(SELECT item_code FROM loose ORDER BY item_code, item_name), ARRAY(SELECT item_name FROM loose ORDER BY item_code, item_name)) k
  LEFT JOIN LATERAL (SELECT * FROM public.paper_sheet_spec(k.item_code, k.item_name) WHERE k.is_paper) s ON true
), classified AS MATERIALIZED (
  -- Paper lines only (all families: paperTypes ignores the family filter).
  SELECT m.*,
    COALESCE(c.paper_type, l.paper_type) AS paper_type, COALESCE(c.is_paper, l.is_paper, false) AS is_paper,
    COALESCE(c.needs_confirmation, true) AS needs_confirmation, c.item_code IS NOT NULL AS in_catalog,
    -- A hand-entered catalog value is trusted as is; a parsed one must be within the parser's bounds.
    CASE WHEN c.source = 'manual' OR COALESCE(c.gsm, l.gsm) BETWEEN 30 AND 600 THEN COALESCE(c.gsm, l.gsm) END AS gsm,
    COALESCE(c.sheet_w_cm, l.sheet_w_cm) AS sheet_w_cm, COALESCE(c.sheet_h_cm, l.sheet_h_cm) AS sheet_h_cm
  FROM matched m
  LEFT JOIN public.paper_item_catalog c ON c.item_code = m.item_code
  LEFT JOIN loose_class l ON c.item_code IS NULL AND l.item_code = m.item_code AND l.item_name = m.item_name
  WHERE COALESCE(c.is_paper, l.is_paper, false)
), paper_base AS (
  SELECT cl.bina_id, cl.item_code, cl.item_name, cl.unit, cl.quantity, cl.unit_price, cl.line_amount,
    cl.supplier_code, cl.supplier_name, cl.invoice_no, cl.work_year, cl.invoice_at, cl.synced_at,
    cl.paper_type, cl.needs_confirmation, cl.in_catalog, cl.gsm, cl.sheet_w_cm, cl.sheet_h_cm,
    EXTRACT(year FROM cl.invoice_at AT TIME ZONE 'Asia/Jerusalem')::integer AS year,
    -- Empty line + empty header currency (the view's 'UNKNOWN') = BINA's local default, ₪.
    CASE WHEN cl.currency = 'UNKNOWN' OR upper(regexp_replace(cl.currency, '[\s"''״׳.]', '', 'g')) IN ('ILS', 'NIS', 'שח', '₪')
         THEN 'ILS' ELSE cl.currency END AS currency,
    cl.currency = 'UNKNOWN' AS currency_assumed,
    CASE WHEN cl.unit IS NULL THEN NULL
         WHEN lower(cl.unit) ~ '^(טון|טונה|ton|tons|t|mt)$' THEN cl.quantity
         WHEN lower(replace(cl.unit, '"', '')) ~ '^(קג|ק''ג|kg|kgs|קילו)$' THEN cl.quantity / 1000 END AS unit_tons,
    (cl.unit IS NULL OR lower(cl.unit) ~ '^(גיליון|גליון|גיליונות|גליונות|sheet|sheets)$')
      AND COALESCE(cl.quantity, 0) <> 0 AND cl.gsm IS NOT NULL
      AND cl.sheet_w_cm BETWEEN 10 AND 200 AND cl.sheet_h_cm BETWEEN 10 AND 200 AS sheet_ok
  FROM classified cl
  WHERE COALESCE(paper_type_filter, '') = '' OR cl.paper_type = paper_type_filter
), paper_calc AS (
  SELECT p.*,
    CASE WHEN p.unit_tons IS NULL AND p.sheet_ok THEN p.quantity * p.sheet_w_cm * p.sheet_h_cm * p.gsm / 1e10 END AS sheet_tons
  FROM paper_base p
), paper AS MATERIALIZED (
  -- Suspect: sheet tons in ₪ with a positive amount whose implied price is outside ₪1,000-50,000 per ton (Kamut is
  -- probably not a sheet count there, or the size / grammage is wrong). Its ₪ stays in the totals; its tons are set
  -- aside. A line with amount 0 or none is not suspect: it keeps its tons and is only left out of ₪/t (priced).
  SELECT c.*,
    CASE WHEN c.unit_tons IS NOT NULL THEN c.unit_tons WHEN NOT c.suspect THEN c.sheet_tons END AS tons,
    CASE WHEN c.unit_tons IS NOT NULL THEN 'unit' WHEN c.suspect THEN 'suspect' WHEN c.sheet_tons IS NOT NULL THEN 'sheets' END AS tons_source
  FROM (SELECT pc.*,
          COALESCE(pc.sheet_tons IS NOT NULL AND pc.currency = 'ILS' AND pc.line_amount > 0
            AND (pc.line_amount / pc.sheet_tons < 1000 OR pc.line_amount / pc.sheet_tons > 50000), false) AS suspect,
          COALESCE(pc.line_amount, 0) <> 0 AS priced
        FROM paper_calc pc) c
), grouped AS (
  SELECT paper_type, year, supplier_code, max(supplier_name) AS supplier_name, unit, currency, tons_source,
    count(*) AS line_count, count(DISTINCT (invoice_no, work_year)) AS invoice_count, count(DISTINCT item_code) AS item_count,
    sum(line_amount) AS amount,
    CASE WHEN unit IS NULL THEN NULL ELSE sum(quantity) END AS quantity,
    CASE WHEN unit IS NULL THEN NULL ELSE
      sum(unit_price * quantity) FILTER (WHERE quantity > 0 AND unit_price > 0) / NULLIF(sum(quantity) FILTER (WHERE quantity > 0 AND unit_price > 0), 0) END AS weighted_unit_price,
    CASE WHEN bool_and(tons IS NOT NULL) THEN round(sum(tons), 4) END AS tons,
    CASE WHEN tons_source IN ('sheets', 'suspect') THEN sum(quantity) END AS sheets,
    CASE WHEN tons_source = 'suspect' THEN round(sum(sheet_tons), 4) END AS suspect_tons,
    -- Tons of the lines that carry a price (amount <> 0): the only tons behind a price per ton.
    CASE WHEN bool_and(tons IS NOT NULL) THEN round(COALESCE(sum(tons) FILTER (WHERE priced), 0), 4) END AS priced_tons,
    count(*) FILTER (WHERE tons IS NOT NULL AND NOT priced) AS no_price_lines,
    unit IS NULL AS unit_missing,
    count(*) FILTER (WHERE needs_confirmation) AS unconfirmed_lines,
    count(*) FILTER (WHERE currency_assumed) AS currency_assumed_lines,
    max(synced_at) AS latest_sync
  FROM paper GROUP BY paper_type, year, supplier_code, unit, currency, tons_source
), items AS (
  SELECT item_code, max(item_name) AS item_name, max(paper_type) AS paper_type, max(gsm) AS gsm,
    max(sheet_w_cm) AS sheet_w_cm, max(sheet_h_cm) AS sheet_h_cm,
    bool_or(in_catalog) AS in_catalog, bool_or(needs_confirmation) AS needs_confirmation, count(*) AS line_count,
    count(*) FILTER (WHERE tons_source IS NULL) AS no_tons_lines,
    count(*) FILTER (WHERE tons_source = 'suspect') AS suspect_lines
  FROM paper GROUP BY item_code
)
SELECT jsonb_build_object(
  'from', date_from, 'to', date_to, 'paperTypeFilter', COALESCE(paper_type_filter, ''),
  'rows', COALESCE((SELECT jsonb_agg(to_jsonb(g) ORDER BY g.paper_type, g.year DESC, g.amount DESC NULLS LAST) FROM (SELECT * FROM grouped ORDER BY paper_type, year DESC, amount DESC NULLS LAST LIMIT 2000) g), '[]'::jsonb),
  'rowsTruncated', (SELECT count(*) > 2000 FROM grouped),
  'items', COALESCE((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.paper_type, i.line_count DESC) FROM (SELECT * FROM items ORDER BY paper_type, line_count DESC LIMIT 1000) i), '[]'::jsonb),
  'paperTypes', COALESCE((SELECT jsonb_agg(DISTINCT paper_type ORDER BY paper_type) FROM classified), '[]'::jsonb),
  'latestSync', (SELECT max(synced_at) FROM paper),
  'coverage', (SELECT jsonb_build_object(
    'invoiceLinesInRange', (SELECT count(*) FROM matched),
    'paperLines', count(*),
    'missingUnitLines', count(*) FILTER (WHERE unit IS NULL),
    'tonsFromUnitLines', count(*) FILTER (WHERE tons_source = 'unit'),
    'tonsFromSheetsLines', count(*) FILTER (WHERE tons_source = 'sheets'),
    'tonsSuspectLines', count(*) FILTER (WHERE tons_source = 'suspect'),
    'tonsNoPriceLines', count(*) FILTER (WHERE tons IS NOT NULL AND NOT priced),
    'tonsMissingLines', count(*) FILTER (WHERE tons_source IS NULL),
    'currencyAssumedLines', count(*) FILTER (WHERE currency_assumed),
    'unknownCurrencyLines', count(*) FILTER (WHERE currency = 'UNKNOWN'),
    'unconfirmedLines', count(*) FILTER (WHERE needs_confirmation),
    'linesNotInCatalog', count(*) FILTER (WHERE NOT in_catalog),
    'catalogItems', (SELECT count(*) FROM public.paper_item_catalog WHERE is_paper),
    'catalogConfirmedItems', (SELECT count(*) FROM public.paper_item_catalog WHERE is_paper AND NOT needs_confirmation),
    'source', 'supplier_invoice_lines (stored, mart_procurement_invoice_lines_mat); paper classification by item rules pending confirmation (Q12)',
    'quantityRule', 'tons from a ton or kg unit, else from sheets (quantity = sheet count) × sheet size × grammage from the item code or name; quantity and unit price only where the invoice line has a unit; sheet tons in ILS with a positive amount and an implied price below 1,000 or above 50,000 per ton are suspect: amount kept, tons and price per ton left out; lines with tons and amount 0 or none keep their tons but are left out of price per ton (priced_tons); an empty BINA currency (line and header) is ILS; currencies never combined')
    FROM paper)
);
$$;

-- 8. The post-sync refresh also adds new items to the paper catalog. A catalog failure never fails the
--    refresh of the stored lines (it is caught, logged as a warning and returned).
CREATE OR REPLACE FUNCTION public.refresh_procurement_invoice_lines()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','pg_catalog' SET statement_timeout TO '120s' AS $$
DECLARE started timestamptz := clock_timestamp(); total bigint; paper_added integer; paper_error text;
BEGIN
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.mart_procurement_invoice_lines_mat;
  SELECT count(*) INTO total FROM public.mart_procurement_invoice_lines_mat;
  BEGIN
    paper_added := public.refresh_paper_item_catalog();
  EXCEPTION WHEN OTHERS THEN
    paper_error := SQLERRM;
    RAISE WARNING 'refresh_paper_item_catalog failed: %', SQLERRM;
  END;
  RETURN jsonb_build_object('rows',total,'refreshedAt',clock_timestamp(),
    'durationMs',round(extract(epoch FROM clock_timestamp()-started)*1000),
    'paperCatalogAdded',paper_added,'paperCatalogError',paper_error);
END $$;

REVOKE ALL ON FUNCTION public.paper_sheet_spec(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.paper_classify_items(text[], text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.paper_rule_for(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.refresh_paper_item_catalog() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_paper_analysis_v1(date, date, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.refresh_procurement_invoice_lines() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.paper_sheet_spec(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.paper_classify_items(text[], text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.paper_rule_for(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.refresh_paper_item_catalog() TO service_role;
GRANT EXECUTE ON FUNCTION public.get_paper_analysis_v1(date, date, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.refresh_procurement_invoice_lines() TO service_role;
COMMIT;
NOTIFY pgrst, 'reload schema';
