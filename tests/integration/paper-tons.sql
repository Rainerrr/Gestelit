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
 ('qa-tons-l5', '{"KodSug":"991003","ShnatAvoda":"2026","KodSapak":"991003","KodParit":"","TeorParit":"נייר נ\"ע 70*100 משקל 90 כיוון ארוך","Yehida":"","Kamut":"1000","Mhir":"0","Matbea":"","Sahacol":"250"}');
SELECT public.refresh_procurement_invoice_lines();

DO $test$ DECLARE r jsonb; c jsonb; BEGIN
  IF NOT (SELECT gsm = 80 AND sheet_w_cm = 90 AND sheet_h_cm = 64 AND is_paper AND paper_type = 'נטול עץ' FROM public.paper_item_catalog WHERE item_code = '500.080.090.064')
    THEN RAISE EXCEPTION 'catalog spec for the Hadera item wrong'; END IF;
  IF (SELECT is_paper FROM public.paper_item_catalog WHERE item_code = 'K.BSP33*22*31') IS DISTINCT FROM false THEN RAISE EXCEPTION 'carton box classified as paper'; END IF;

  r := public.get_paper_analysis_v1('2026-01-01', '2026-12-31', '');
  c := r->'coverage';
  IF (c->>'paperLines')::int <> 4 OR (c->>'tonsFromSheetsLines')::int <> 2 OR (c->>'tonsFromUnitLines')::int <> 1 OR (c->>'tonsMissingLines')::int <> 1
     OR (c->>'currencyAssumedLines')::int <> 2 OR (c->>'unknownCurrencyLines')::int <> 0 OR (c->>'missingUnitLines')::int <> 3 OR (c->>'linesNotInCatalog')::int <> 1
    THEN RAISE EXCEPTION 'coverage wrong: %', c; END IF;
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
SELECT 'PASS: paper tons from sheets (code, name, manual size), unit tons, box exclusion, ₪ default, coverage' AS result;
ROLLBACK;
