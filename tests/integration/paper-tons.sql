-- Paper tons from sheets and the ₪ default (migration 20261212100000). LOCAL or staging copy only; rolled back.
--   docker --context colima exec -i -e PGPASSWORD=postgres gestelit-migcheck-db \
--     psql -U supabase_admin -h localhost -d <db> -v ON_ERROR_STOP=1 < tests/integration/paper-tons.sql
BEGIN;
INSERT INTO public.bina_heshsapakrashi (bina_id, data) VALUES
 ('qa-tons-h1', '{"MisparHeshSapak":"991001","ShnatAvoda":"2026","KodSapak":"991001","ShemSapak":"QA נייר חדרה","Tarik":"2026-07-01","MatbeaMatah":""}'),
 ('qa-tons-h2', '{"MisparHeshSapak":"991002","ShnatAvoda":"2026","KodSapak":"991002","ShemSapak":"QA יבואן","Tarik":"2026-07-02","MatbeaMatah":"USD"}'),
 ('qa-tons-h3', '{"MisparHeshSapak":"991003","ShnatAvoda":"2026","KodSapak":"991003","ShemSapak":"QA ספק שקלים","Tarik":"2026-07-03","MatbeaMatah":"ש\"ח"}');
INSERT INTO public.bina_heshsapaknigrar (bina_id, data) VALUES
 -- The production sample: 46,000 sheets 90 × 64 cm at 80 g/m² = 2.11968 t for ₪8,056, no unit, no currency.
 ('qa-tons-l1', '{"KodSug":"991001","ShnatAvoda":"2026","KodSapak":"991001","KodParit":"500.080.090.064","TeorParit":"נע 64*90 80 קצר\r\n ","Yehida":"","Kamut":"46000","Mhir":"0","Matbea":"","Sahacol":"8056"}'),
 -- A carton box: never paper, never sheets.
 ('qa-tons-l2', '{"KodSug":"991001","ShnatAvoda":"2026","KodSapak":"991001","KodParit":"K.BSP33*22*31","TeorParit":"קופסא קרטון מידות מספר 2 33*22*31","Yehida":"0","Kamut":"500","Mhir":"2","Matbea":"","Sahacol":"1000"}'),
 -- Paper with no size anywhere: no tons.
 ('qa-tons-l3', '{"KodSug":"991001","ShnatAvoda":"2026","KodSapak":"991001","KodParit":"QA-REEL","TeorParit":"נייר גליל אופסט 80 גר","Yehida":"","Kamut":"3","Mhir":"0","Matbea":"","Sahacol":"900"}'),
 -- Import in tons: the unit wins, currency from the header.
 ('qa-tons-l4', '{"KodSug":"991002","ShnatAvoda":"2026","KodSapak":"991002","KodParit":"500.115.100.070","TeorParit":"כרומו מט 70X100 115","Yehida":"טון","Kamut":"20","Mhir":"900","Matbea":"","Sahacol":"18000"}'),
 -- Explicit shekels on the header: ILS, not assumed. Blank code: classified on the fly (not in the catalog).
 ('qa-tons-l5', '{"KodSug":"991003","ShnatAvoda":"2026","KodSapak":"991003","KodParit":"","TeorParit":"נייר נ\"ע 70*100 משקל 90 כיוון ארוך","Yehida":"","Kamut":"1000","Mhir":"0","Matbea":"","Sahacol":"250"}'),
 -- Production items the name rules missed: a structured code is paper, family from the prefix (310 = מט).
 ('qa-tons-l6', '{"KodSug":"991001","ShnatAvoda":"2026","KodSapak":"991001","KodParit":"310.157.090.064","TeorParit":"מט 64*90 157 קצר","Yehida":"","Kamut":"10000","Mhir":"0","Matbea":"","Sahacol":"4500"}'),
 -- Unknown prefix, no paper word in the name: still paper (נייר אחר).
 ('qa-tons-l7', '{"KodSug":"991001","ShnatAvoda":"2026","KodSapak":"991001","KodParit":"777.100.100.070","TeorParit":"משהו 70*100 100","Yehida":"","Kamut":"1000","Mhir":"0","Matbea":"","Sahacol":"300"}'),
 -- Suspect: 10,000 sheets 64 × 90 at 157 g = 0.904 t for ₪90 = ₪100/t: amount kept, tons set aside.
 ('qa-tons-l8', '{"KodSug":"991001","ShnatAvoda":"2026","KodSapak":"991001","KodParit":"310.157.090.064","TeorParit":"מט 64*90 157 קצר","Yehida":"","Kamut":"10000","Mhir":"0","Matbea":"","Sahacol":"90"}'),
 -- No price on the line (amount 0): the sheets arrived, so the tons count, but not in ₪ per ton; never suspect.
 ('qa-tons-l9', '{"KodSug":"991001","ShnatAvoda":"2026","KodSapak":"991001","KodParit":"310.157.090.064","TeorParit":"מט 64*90 157 קצר","Yehida":"","Kamut":"10000","Mhir":"0","Matbea":"","Sahacol":"0"}'),
 -- Production false positives: shipping cartons, plates, varnish, cups, blanket packing, outsourcing text.
 ('qa-tons-x1', '{"KodSug":"991001","ShnatAvoda":"2026","KodSapak":"991001","KodParit":"8N44922105","TeorParit":"קרטון מס. 1 גסטליט מודפס","Yehida":"","Kamut":"100","Mhir":"0","Matbea":"","Sahacol":"11"}'),
 ('qa-tons-x2', '{"KodSug":"991001","ShnatAvoda":"2026","KodSapak":"991001","KodParit":"N1362","TeorParit":"קרטון 4A נמוך","Yehida":"","Kamut":"100","Mhir":"0","Matbea":"","Sahacol":"12"}'),
 ('qa-tons-x3', '{"KodSug":"991001","ShnatAvoda":"2026","KodSapak":"991001","KodParit":"print.לוחות אופסט","TeorParit":"לוחות אופסט 790*1030 -דוט","Yehida":"","Kamut":"100","Mhir":"0","Matbea":"","Sahacol":"13"}'),
 ('qa-tons-x4', '{"KodSug":"991001","ShnatAvoda":"2026","KodSapak":"991001","KodParit":"P.LAKA.SAMIMAT.0","TeorParit":"לכה מים חצי מט Silk Matt","Yehida":"","Kamut":"100","Mhir":"0","Matbea":"","Sahacol":"14"}'),
 ('qa-tons-x5', '{"KodSug":"991001","ShnatAvoda":"2026","KodSapak":"991001","KodParit":"כבוד","TeorParit":"כוסות נייר שתיה חמה","Yehida":"","Kamut":"100","Mhir":"0","Matbea":"","Sahacol":"15"}'),
 ('qa-tons-x6', '{"KodSug":"991001","ShnatAvoda":"2026","KodSapak":"991001","KodParit":"P.UNBLAPA040.MO3","TeorParit":"נייר מילוי לאנדר בלנקט 103X79.5X0.40","Yehida":"","Kamut":"100","Mhir":"0","Matbea":"","Sahacol":"16"}'),
 ('qa-tons-x7', '{"KodSug":"991001","ShnatAvoda":"2026","KodSapak":"991001","KodParit":"עבודות חוץ","TeorParit":"בבקשה לאשר מול הקדם דפוס את הנייר","Yehida":"","Kamut":"1","Mhir":"0","Matbea":"","Sahacol":"17"}'),
 ('qa-tons-x8', '{"KodSug":"991001","ShnatAvoda":"2026","KodSapak":"991001","KodParit":"עבודות חוץ","TeorParit":"הדבקת קו SL ואריזה בקרטון מאסטר","Yehida":"","Kamut":"1","Mhir":"0","Matbea":"","Sahacol":"18"}');
SELECT public.refresh_procurement_invoice_lines();

DO $test$ DECLARE r jsonb; c jsonb; BEGIN
  IF NOT (SELECT gsm = 80 AND sheet_w_cm = 90 AND sheet_h_cm = 64 AND is_paper AND paper_type = 'נטול עץ' FROM public.paper_item_catalog WHERE item_code = '500.080.090.064')
    THEN RAISE EXCEPTION 'catalog spec for the Hadera item wrong'; END IF;
  IF (SELECT is_paper FROM public.paper_item_catalog WHERE item_code = 'K.BSP33*22*31') IS DISTINCT FROM false THEN RAISE EXCEPTION 'carton box classified as paper'; END IF;

  r := public.get_paper_analysis_v1('2026-01-01', '2026-12-31', '');
  c := r->'coverage';
  IF (c->>'paperLines')::int <> 8 OR (c->>'tonsFromSheetsLines')::int <> 5 OR (c->>'tonsFromUnitLines')::int <> 1 OR (c->>'tonsMissingLines')::int <> 1
     OR (c->>'tonsSuspectLines')::int <> 1 OR (c->>'tonsNoPriceLines')::int <> 1 OR (c->>'currencyAssumedLines')::int <> 6
     OR (c->>'unknownCurrencyLines')::int <> 0 OR (c->>'missingUnitLines')::int <> 7 OR (c->>'linesNotInCatalog')::int <> 1
    THEN RAISE EXCEPTION 'coverage wrong: %', c; END IF;
  -- Structured codes: family from the prefix; unknown prefix = נייר אחר.
  -- The 310 sheet group: the priced line and the amount-0 line both in the tons; only the priced one in priced_tons.
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'rows') x WHERE x->>'paper_type' = 'כרומו מט' AND x->>'tons_source' = 'sheets'
     AND (x->>'tons')::numeric = 1.8086 AND (x->>'priced_tons')::numeric = 0.9043 AND (x->>'no_price_lines')::int = 1 AND (x->>'amount')::numeric = 4500)
    THEN RAISE EXCEPTION 'structured 310 row wrong: %', r->'rows'; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'rows') x WHERE x->>'paper_type' = 'נייר אחר' AND (x->>'tons')::numeric = 0.07)
    THEN RAISE EXCEPTION 'unknown structured prefix not paper: %', r->'rows'; END IF;
  -- Suspect: ₪ kept, tons null, the set-aside tons reported.
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'rows') x WHERE x->>'tons_source' = 'suspect' AND x->'tons' = 'null'::jsonb
     AND (x->>'amount')::numeric = 90 AND (x->>'suspect_tons')::numeric = 0.9043 AND (x->>'sheets')::numeric = 10000)
    THEN RAISE EXCEPTION 'suspect row wrong: %', r->'rows'; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'items') i WHERE i->>'item_code' = '310.157.090.064' AND (i->>'suspect_lines')::int = 1)
    THEN RAISE EXCEPTION 'item suspect count wrong: %', r->'items'; END IF;
  -- None of the production false positives is paper.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(r->'rows') x WHERE (x->>'amount')::numeric BETWEEN 11 AND 18) THEN RAISE EXCEPTION 'false positive leaked: %', r->'rows'; END IF;
  IF EXISTS (SELECT 1 FROM public.paper_item_catalog WHERE is_paper AND item_code IN ('8N44922105','N1362','print.לוחות אופסט','P.LAKA.SAMIMAT.0','כבוד','P.UNBLAPA040.MO3','עבודות חוץ'))
    THEN RAISE EXCEPTION 'false positive in the catalog as paper'; END IF;
  -- A broken regex rule is rejected on insert.
  BEGIN
    INSERT INTO public.paper_item_rules (match_field, match_kind, pattern, paper_type, is_paper) VALUES ('item_code','regex','^(300','x',true);
    RAISE EXCEPTION 'broken regex accepted';
  EXCEPTION WHEN invalid_regular_expression THEN NULL; END;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'rows') x WHERE (x->>'supplier_code')::int = 991001 AND x->>'tons_source' = 'sheets'
     AND x->>'currency' = 'ILS' AND (x->>'tons')::numeric = 2.1197 AND (x->>'sheets')::numeric = 46000 AND (x->>'currency_assumed_lines')::int = 1
     AND x->'quantity' = 'null'::jsonb AND (x->>'unit_missing')::boolean) THEN RAISE EXCEPTION 'sheet row wrong: %', r->'rows'; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'rows') x WHERE (x->>'supplier_code')::int = 991001 AND x->'tons_source' = 'null'::jsonb
     AND x->'tons' = 'null'::jsonb AND (x->>'amount')::numeric = 900) THEN RAISE EXCEPTION 'reel row wrong: %', r->'rows'; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'rows') x WHERE (x->>'supplier_code')::int = 991002 AND x->>'tons_source' = 'unit'
     AND x->>'currency' = 'USD' AND (x->>'tons')::numeric = 20) THEN RAISE EXCEPTION 'unit row wrong: %', r->'rows'; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'rows') x WHERE (x->>'supplier_code')::int = 991003 AND x->>'tons_source' = 'sheets'
     AND x->>'currency' = 'ILS' AND (x->>'currency_assumed_lines')::int = 0 AND (x->>'tons')::numeric = 0.063) THEN RAISE EXCEPTION 'on-the-fly row wrong: %', r->'rows'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(r->'rows') x WHERE (x->>'amount')::numeric = 1000) THEN RAISE EXCEPTION 'carton leaked into paper'; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'items') i WHERE i->>'item_code' = '500.080.090.064' AND (i->>'sheet_w_cm')::numeric = 90 AND (i->>'no_tons_lines')::int = 0)
    THEN RAISE EXCEPTION 'item spec wrong: %', r->'items'; END IF;

  -- A hand-entered size wins over the parsed one, and refresh never overwrites it.
  UPDATE public.paper_item_catalog SET sheet_w_cm = 100, sheet_h_cm = 70, source = 'manual' WHERE item_code = '500.080.090.064';
  PERFORM public.refresh_paper_item_catalog();
  r := public.get_paper_analysis_v1('2026-01-01', '2026-12-31', 'נטול עץ');
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'rows') x WHERE (x->>'supplier_code')::int = 991001 AND (x->>'tons')::numeric = 2.576)
    THEN RAISE EXCEPTION 'manual size ignored: %', r->'rows'; END IF;

  IF has_function_privilege('anon', 'public.paper_sheet_spec(text,text)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.paper_classify_items(text[],text[])', 'EXECUTE')
    THEN RAISE EXCEPTION 'public execute on paper helpers'; END IF;
END $test$;
SELECT 'PASS: paper tons from sheets (code, name, manual size), structured-code families, exclusions, suspect lines, unit tons, ₪ default, coverage' AS result;
ROLLBACK;
