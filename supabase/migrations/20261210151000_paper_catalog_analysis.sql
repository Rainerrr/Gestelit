-- Paper screen v1 (plan 1.7 / R6 first half): which invoice items are paper, and
-- per paper type x year: suppliers, amounts, quantities and unit price where the unit exists.
-- Classification is a FIRST GUESS from item-code/name patterns and every seeded row is
-- marked needs_confirmation until Hila confirms it (open question Q12: how paper items
-- are identified in BINA and in which unit). BINA item-code prefixes are not known yet,
-- so the seeded rules match the item name; code-prefix rules can be added as rows.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='120s';

CREATE TABLE public.paper_item_rules (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_field text NOT NULL CHECK (match_field IN ('item_code','item_name')),
  match_kind text NOT NULL CHECK (match_kind IN ('prefix','contains')),
  pattern text NOT NULL CHECK (length(btrim(pattern)) BETWEEN 1 AND 80),
  paper_type text NOT NULL CHECK (length(btrim(paper_type)) BETWEEN 1 AND 80),
  finish text CHECK (finish IS NULL OR length(finish) <= 40),
  is_paper boolean NOT NULL DEFAULT true,
  priority integer NOT NULL DEFAULT 100,
  is_active boolean NOT NULL DEFAULT true,
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (match_field, match_kind, pattern)
);

-- Lower priority wins. Exclusions first (items whose name contains "נייר" but are not print paper).
INSERT INTO public.paper_item_rules (match_field, match_kind, pattern, paper_type, finish, is_paper, priority, note) VALUES
 ('item_name','contains','נייר דבק','לא נייר הדפסה',NULL,false,10,'סרט הדבקה'),
 ('item_name','contains','נייר טואלט','לא נייר הדפסה',NULL,false,10,'מוצרי ניקיון'),
 ('item_name','contains','מגבות נייר','לא נייר הדפסה',NULL,false,10,'מוצרי ניקיון'),
 ('item_name','contains','נייר זכוכית','לא נייר הדפסה',NULL,false,10,'שיוף'),
 ('item_name','contains','נייר מגבת','לא נייר הדפסה',NULL,false,10,'מוצרי ניקיון'),
 ('item_name','contains','כרומו מט','כרומו מט','מט',true,50,''),
 ('item_name','contains','כרומו מבריק','כרומו מבריק','מבריק',true,50,''),
 ('item_name','contains','כרומו משי','כרומו מט','משי',true,50,'משי מסווג כמט עד אישור'),
 ('item_name','contains','silk','כרומו מט','משי',true,60,''),
 ('item_name','contains','matt','כרומו מט','מט',true,60,''),
 ('item_name','contains','gloss','כרומו מבריק','מבריק',true,60,''),
 ('item_name','contains','כרומו','כרומו',NULL,true,70,''),
 ('item_name','contains','מונקן','מונקן',NULL,true,70,''),
 ('item_name','contains','munken','מונקן',NULL,true,70,''),
 ('item_name','contains','אופסט','אופסט',NULL,true,70,''),
 ('item_name','contains','offset','אופסט',NULL,true,70,''),
 ('item_name','contains','בריסטול','בריסטול',NULL,true,70,''),
 ('item_name','contains','bristol','בריסטול',NULL,true,70,''),
 ('item_name','contains','דופלקס','קרטון דופלקס',NULL,true,70,''),
 ('item_name','contains','duplex','קרטון דופלקס',NULL,true,70,''),
 ('item_name','contains','עיתון','נייר עיתון',NULL,true,70,''),
 ('item_name','contains','מדבקה','נייר מדבקה',NULL,true,80,''),
 ('item_name','contains','קרטון','קרטון',NULL,true,90,'עלול לכלול קרטוני אריזה; לבדיקה'),
 ('item_name','contains','נייר','נייר אחר',NULL,true,95,''),
 ('item_name','contains','paper','נייר אחר',NULL,true,95,'');

CREATE TABLE public.paper_item_catalog (
  item_code text PRIMARY KEY CHECK (length(btrim(item_code)) BETWEEN 1 AND 80),
  item_name text NOT NULL DEFAULT '',
  paper_type text NOT NULL CHECK (length(btrim(paper_type)) BETWEEN 1 AND 80),
  grade text,
  gsm integer CHECK (gsm IS NULL OR gsm BETWEEN 20 AND 2000),
  size text,
  finish text,
  is_paper boolean NOT NULL DEFAULT true,
  source text NOT NULL DEFAULT 'pattern' CHECK (source IN ('pattern','manual')),
  rule_id integer REFERENCES public.paper_item_rules(id) ON DELETE SET NULL,
  needs_confirmation boolean NOT NULL DEFAULT true,
  confirmed_by uuid REFERENCES public.sales_users(id),
  confirmed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.paper_item_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paper_item_catalog ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.paper_item_rules, public.paper_item_catalog FROM anon, authenticated;
GRANT ALL ON public.paper_item_rules, public.paper_item_catalog TO service_role;
CREATE TRIGGER paper_item_catalog_updated BEFORE UPDATE ON public.paper_item_catalog
  FOR EACH ROW EXECUTE FUNCTION public.sales_foundation_set_updated_at();

CREATE OR REPLACE FUNCTION public.paper_rule_for(code text, name text)
RETURNS public.paper_item_rules LANGUAGE sql STABLE SET search_path = public, pg_catalog AS $$
  SELECT r.* FROM public.paper_item_rules r
  WHERE r.is_active AND (
    (r.match_field = 'item_code' AND r.match_kind = 'prefix' AND lower(COALESCE(code,'')) LIKE lower(r.pattern) || '%') OR
    (r.match_field = 'item_code' AND r.match_kind = 'contains' AND strpos(lower(COALESCE(code,'')), lower(r.pattern)) > 0) OR
    (r.match_field = 'item_name' AND r.match_kind = 'prefix' AND lower(COALESCE(name,'')) LIKE lower(r.pattern) || '%') OR
    (r.match_field = 'item_name' AND r.match_kind = 'contains' AND strpos(lower(COALESCE(name,'')), lower(r.pattern)) > 0))
  ORDER BY r.priority, r.id LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public.paper_gsm_from_name(name text)
RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = public, pg_catalog AS $$
  SELECT CASE WHEN g BETWEEN 20 AND 2000 THEN g END FROM (
    SELECT (substring(COALESCE(name,'') FROM '(\d{2,4})\s*(?:גר|גרם|gr|gsm|g(?![a-z]))'))::integer AS g) x
$$;

-- Adds newly seen invoice items that match a rule. Never overwrites an existing row,
-- so a confirmed or hand-edited classification is kept.
CREATE OR REPLACE FUNCTION public.refresh_paper_item_catalog()
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_catalog AS $$
DECLARE added integer;
BEGIN
  INSERT INTO public.paper_item_catalog (item_code, item_name, paper_type, gsm, finish, is_paper, source, rule_id, needs_confirmation)
  SELECT i.item_code, i.item_name, r.paper_type, public.paper_gsm_from_name(i.item_name), r.finish, r.is_paper, 'pattern', r.id, true
  FROM (SELECT btrim(item_code) AS item_code, max(item_name) AS item_name FROM public.mart_procurement_invoice_lines
        WHERE NULLIF(NULLIF(btrim(item_code),''),'_') IS NOT NULL GROUP BY btrim(item_code)) i
  CROSS JOIN LATERAL public.paper_rule_for(i.item_code, i.item_name) r
  WHERE r.id IS NOT NULL
  ON CONFLICT (item_code) DO NOTHING;
  GET DIAGNOSTICS added = ROW_COUNT;
  RETURN added;
END $$;
SELECT public.refresh_paper_item_catalog();

-- Per paper type x calendar year (Asia/Jerusalem) x supplier x unit x currency.
-- Currencies are never combined. A group without a unit has quantity, unit price and
-- tons NULL and unit_missing = true: the screen labels it, it is never shown as 0.
-- Items not yet in the catalog are classified on the fly by the same rules (flagged).
CREATE OR REPLACE FUNCTION public.get_paper_analysis_v1(date_from date, date_to date, paper_type_filter text DEFAULT '')
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_catalog SET statement_timeout = '15s' AS $$
WITH matched AS MATERIALIZED (
  SELECT m.* FROM public.mart_procurement_invoice_lines m
  WHERE m.invoice_at >= date_from AND m.invoice_at < date_to + 1
    AND date_from <= date_to AND date_to - date_from <= 3660
    AND (NULLIF(NULLIF(btrim(m.item_code),''),'_') IS NOT NULL
      OR COALESCE(m.quantity,0) <> 0 OR COALESCE(m.unit_price,0) <> 0 OR COALESCE(m.line_amount,0) <> 0)
), classified AS MATERIALIZED (
  SELECT m.*, COALESCE(c.paper_type, r.paper_type) AS paper_type, COALESCE(c.is_paper, r.is_paper, false) AS is_paper,
    COALESCE(c.needs_confirmation, true) AS needs_confirmation, c.item_code IS NOT NULL AS in_catalog,
    COALESCE(c.gsm, public.paper_gsm_from_name(m.item_name)) AS gsm,
    EXTRACT(year FROM m.invoice_at AT TIME ZONE 'Asia/Jerusalem')::integer AS year,
    CASE WHEN m.unit IS NULL THEN NULL
         WHEN lower(m.unit) ~ '^(טון|טונה|ton|tons|t|mt)$' THEN m.quantity
         WHEN lower(replace(m.unit,'"','')) ~ '^(קג|ק''ג|kg|kgs|קילו)$' THEN m.quantity / 1000 END AS tons
  FROM matched m
  LEFT JOIN public.paper_item_catalog c ON c.item_code = btrim(m.item_code)
  LEFT JOIN LATERAL (SELECT * FROM public.paper_rule_for(m.item_code, m.item_name) WHERE c.item_code IS NULL) r ON true
), paper AS MATERIALIZED (
  SELECT * FROM classified WHERE is_paper AND (COALESCE(paper_type_filter,'') = '' OR paper_type = paper_type_filter)
), grouped AS (
  SELECT paper_type, year, supplier_code, max(supplier_name) AS supplier_name, unit, currency,
    count(*) AS line_count, count(DISTINCT (invoice_no, work_year)) AS invoice_count, count(DISTINCT item_code) AS item_count,
    sum(line_amount) AS amount,
    CASE WHEN unit IS NULL THEN NULL ELSE sum(quantity) END AS quantity,
    CASE WHEN unit IS NULL THEN NULL ELSE
      sum(unit_price * quantity) FILTER (WHERE quantity > 0 AND unit_price > 0) / NULLIF(sum(quantity) FILTER (WHERE quantity > 0 AND unit_price > 0), 0) END AS weighted_unit_price,
    CASE WHEN bool_and(tons IS NOT NULL) THEN sum(tons) END AS tons,
    unit IS NULL AS unit_missing,
    count(*) FILTER (WHERE needs_confirmation) AS unconfirmed_lines,
    max(synced_at) AS latest_sync
  FROM paper GROUP BY paper_type, year, supplier_code, unit, currency
), items AS (
  SELECT btrim(item_code) AS item_code, max(item_name) AS item_name, max(paper_type) AS paper_type, max(gsm) AS gsm,
    bool_or(in_catalog) AS in_catalog, bool_or(needs_confirmation) AS needs_confirmation, count(*) AS line_count
  FROM paper GROUP BY btrim(item_code)
)
SELECT jsonb_build_object(
  'from', date_from, 'to', date_to, 'paperTypeFilter', COALESCE(paper_type_filter,''),
  'rows', COALESCE((SELECT jsonb_agg(to_jsonb(g) ORDER BY g.paper_type, g.year DESC, g.amount DESC NULLS LAST) FROM (SELECT * FROM grouped ORDER BY paper_type, year DESC, amount DESC NULLS LAST LIMIT 2000) g), '[]'::jsonb),
  'rowsTruncated', (SELECT count(*) > 2000 FROM grouped),
  'items', COALESCE((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.paper_type, i.line_count DESC) FROM (SELECT * FROM items ORDER BY paper_type, line_count DESC LIMIT 1000) i), '[]'::jsonb),
  'paperTypes', COALESCE((SELECT jsonb_agg(DISTINCT paper_type ORDER BY paper_type) FROM classified WHERE is_paper), '[]'::jsonb),
  'latestSync', (SELECT max(synced_at) FROM paper),
  'coverage', jsonb_build_object(
    'invoiceLinesInRange', (SELECT count(*) FROM matched),
    'paperLines', (SELECT count(*) FROM paper),
    'missingUnitLines', (SELECT count(*) FROM paper WHERE unit IS NULL),
    'unknownCurrencyLines', (SELECT count(*) FROM paper WHERE currency = 'UNKNOWN'),
    'unconfirmedLines', (SELECT count(*) FROM paper WHERE needs_confirmation),
    'linesNotInCatalog', (SELECT count(*) FROM paper WHERE NOT in_catalog),
    'catalogItems', (SELECT count(*) FROM public.paper_item_catalog WHERE is_paper),
    'catalogConfirmedItems', (SELECT count(*) FROM public.paper_item_catalog WHERE is_paper AND NOT needs_confirmation),
    'source', 'supplier_invoice_lines; paper classification by item rules pending confirmation (Q12)',
    'quantityRule', 'quantity and unit price only where the invoice line has a unit; tons only for ton or kg units; currencies never combined')
);
$$;

REVOKE ALL ON FUNCTION public.paper_rule_for(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.paper_gsm_from_name(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.refresh_paper_item_catalog() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_paper_analysis_v1(date, date, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.paper_rule_for(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.paper_gsm_from_name(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.refresh_paper_item_catalog() TO service_role;
GRANT EXECUTE ON FUNCTION public.get_paper_analysis_v1(date, date, text) TO service_role;
COMMIT;
NOTIFY pgrst, 'reload schema';
