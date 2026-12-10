-- Run after migrations 20261210150000 and 20261210151000 on a LOCAL or staging copy only.
-- Everything happens in one transaction that is rolled back.
--   docker --context colima exec -i -e PGPASSWORD=postgres gestelit-migcheck-db \
--     psql -U supabase_admin -h localhost -d <db> -v ON_ERROR_STOP=1 < tests/integration/landed-cost-paper.sql
BEGIN;
INSERT INTO public.sales_users (id, email, full_name, password_hash, portal_role)
VALUES ('00000000-0000-4000-8000-0000000000aa', 'qa-landed@example.test', 'QA רכש', 'x', 'purchasing');

-- A: 25 t, goods 700 $/t at 3.7, defaults 4% + 2,600, 5,700 deposit; final goods at 3.65.
SELECT public.save_import_file('00000000-0000-4000-8000-0000000000aa', 'purchasing',
  '{"reference":"QA-A","currency":"USD","fx_rate":3.7,"total_tons":25,"order_date":"2026-12-01"}',
  '[{"kind":"goods","amount":17500,"currency":"USD"},
    {"kind":"deposit","amount":5700,"currency":"ILS"},
    {"kind":"goods","stage":"final","amount":17500,"currency":"USD","fx_rate":3.65}]');
-- B: same goods, actual port release 3,000 ILS overrides the 4%; dated after the new default.
SELECT public.save_import_file('00000000-0000-4000-8000-0000000000aa', 'purchasing',
  '{"reference":"QA-B","currency":"USD","fx_rate":3.7,"total_tons":25,"order_date":"2027-02-01"}',
  '[{"kind":"goods","amount":17500,"currency":"USD"},{"kind":"port_release","amount":3000,"currency":"ILS"}]');
-- C: no override, dated after the new default -> 5%.
SELECT public.save_import_file('00000000-0000-4000-8000-0000000000aa', 'purchasing',
  '{"reference":"QA-C","currency":"USD","fx_rate":3.7,"total_tons":25,"order_date":"2027-02-01"}',
  '[{"kind":"goods","amount":17500,"currency":"USD"}]');
-- D: EUR goods line in a USD file with no rate -> total unknown, never 0.
SELECT public.save_import_file('00000000-0000-4000-8000-0000000000aa', 'purchasing',
  '{"reference":"QA-D","currency":"USD","fx_rate":3.7,"total_tons":25,"order_date":"2026-12-01"}',
  '[{"kind":"goods","amount":1000,"currency":"EUR"}]');
SELECT public.add_landed_cost_default('00000000-0000-4000-8000-0000000000aa', 'purchasing', '2027-01-01', 5, 2600, 25, 'QA');

DO $test$ DECLARE r jsonb; a jsonb; b jsonb; c jsonb; d jsonb; fid uuid; stamp timestamptz; BEGIN
  r := public.get_landed_costs(NULL, 'QA-');
  SELECT x INTO a FROM jsonb_array_elements(r->'files') x WHERE x->>'reference' = 'QA-A';
  SELECT x INTO b FROM jsonb_array_elements(r->'files') x WHERE x->>'reference' = 'QA-B';
  SELECT x INTO c FROM jsonb_array_elements(r->'files') x WHERE x->>'reference' = 'QA-C';
  SELECT x INTO d FROM jsonb_array_elements(r->'files') x WHERE x->>'reference' = 'QA-D';
  IF (a#>>'{estimated,total_ils}')::numeric <> 69940 OR (a#>>'{estimated,per_ton_ils}')::numeric <> 2797.6 THEN RAISE EXCEPTION 'A estimated wrong: %', a; END IF;
  IF (a->>'deposits_excluded_ils')::numeric <> 5700 THEN RAISE EXCEPTION 'A deposit not separated: %', a; END IF;
  IF (a#>>'{final,total_ils}')::numeric <> 69030 OR a#>>'{final,components,port_release,source}' <> 'default' THEN RAISE EXCEPTION 'A final wrong: %', a; END IF;
  IF (b#>>'{estimated,total_ils}')::numeric <> 70350 OR b#>>'{estimated,components,port_release,source}' <> 'lines' THEN RAISE EXCEPTION 'B override wrong: %', b; END IF;
  IF (c#>>'{estimated,total_ils}')::numeric <> 70587.5 OR (c#>>'{defaults_applied,port_release_pct}')::numeric <> 5 THEN RAISE EXCEPTION 'C new default not applied: %', c; END IF;
  IF (d#>'{estimated,total_ils}') <> 'null'::jsonb OR (d->>'lines_missing_fx')::int <> 1 THEN RAISE EXCEPTION 'D missing rate shown as a number: %', d; END IF;
  IF (SELECT count(*) FROM public.import_file_audit WHERE actor_id = '00000000-0000-4000-8000-0000000000aa') <> 5 THEN RAISE EXCEPTION 'audit rows missing'; END IF;
  SELECT id, updated_at INTO fid, stamp FROM public.import_files WHERE reference = 'QA-C';
  BEGIN
    PERFORM public.save_import_file('00000000-0000-4000-8000-0000000000aa', 'purchasing',
      jsonb_build_object('id', fid, 'reference', 'QA-C', 'currency', 'USD', 'total_tons', 25), '[]', stamp - interval '1 second');
    RAISE EXCEPTION 'stale write accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'STALE_RECORD' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.save_import_file('00000000-0000-4000-8000-0000000000aa', 'sales', '{"reference":"QA-X"}', '[]');
    RAISE EXCEPTION 'sales write accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'IMPORT_WRITE_FORBIDDEN' THEN RAISE; END IF; END;
  IF has_function_privilege('anon', 'public.get_landed_costs(uuid,text)', 'EXECUTE') THEN RAISE EXCEPTION 'public execute'; END IF;
END $test$;

-- Paper: two suppliers, one line without a unit, one exclusion, one non-paper item.
INSERT INTO public.bina_heshsapakrashi (bina_id, data) VALUES
 ('qa-paper-h1', '{"MisparHeshSapak":"990001","ShnatAvoda":"2025","KodSapak":"990001","ShemSapak":"QA ספק נייר א","Tarik":"2025-03-01","MatbeaMatah":"ש\"ח"}'),
 ('qa-paper-h2', '{"MisparHeshSapak":"990002","ShnatAvoda":"2026","KodSapak":"990002","ShemSapak":"QA ספק נייר ב","Tarik":"2026-04-01","MatbeaMatah":"ש\"ח"}');
INSERT INTO public.bina_heshsapaknigrar (bina_id, data) VALUES
 ('qa-paper-l1', '{"KodSug":"990001","ShnatAvoda":"2025","KodSapak":"990001","KodParit":"QA-P1","TeorParit":"כרומו מט 115 גר 70/100","Yehida":"טון","Kamut":"2","Mhir":"3000","Sahacol":"6000"}'),
 ('qa-paper-l2', '{"KodSug":"990001","ShnatAvoda":"2025","KodSapak":"990001","KodParit":"QA-P1","TeorParit":"כרומו מט 115 גר 70/100","Yehida":"","Kamut":"5","Mhir":"10","Sahacol":"50"}'),
 ('qa-paper-l3', '{"KodSug":"990001","ShnatAvoda":"2025","KodSapak":"990001","KodParit":"QA-T1","TeorParit":"נייר דבק חום","Yehida":"יח","Kamut":"4","Mhir":"5","Sahacol":"20"}'),
 ('qa-paper-l4', '{"KodSug":"990001","ShnatAvoda":"2025","KodSapak":"990001","KodParit":"QA-S1","TeorParit":"ברגים","Yehida":"יח","Kamut":"4","Mhir":"5","Sahacol":"20"}'),
 ('qa-paper-l5', '{"KodSug":"990002","ShnatAvoda":"2026","KodSapak":"990002","KodParit":"QA-P1","TeorParit":"כרומו מט 115 גר 70/100","Yehida":"ק\"ג","Kamut":"1500","Mhir":"3.2","Sahacol":"4800"}');
-- The paper analysis reads the stored lines (refreshed after each BINA sync, which also refreshes the paper catalog).
SELECT public.refresh_procurement_invoice_lines();

DO $test$ DECLARE r jsonb; added integer; BEGIN
  r := public.get_paper_analysis_v1('2025-01-01', '2026-12-31', 'כרומו מט');
  IF (r#>>'{coverage,paperLines}')::int <> 3 OR (r#>>'{coverage,missingUnitLines}')::int <> 1 THEN RAISE EXCEPTION 'paper lines wrong: %', r; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'rows') x WHERE (x->>'year')::int = 2025 AND (x->>'supplier_code')::int = 990001 AND x->>'unit' = 'טון'
     AND (x->>'amount')::numeric = 6000 AND (x->>'tons')::numeric = 2 AND (x->>'weighted_unit_price')::numeric = 3000) THEN RAISE EXCEPTION 'ton row wrong: %', r; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'rows') x WHERE (x->>'unit_missing')::boolean AND (x->>'amount')::numeric = 50
     AND x->'quantity' = 'null'::jsonb AND x->'weighted_unit_price' = 'null'::jsonb AND x->'tons' = 'null'::jsonb) THEN RAISE EXCEPTION 'missing unit shown as a number: %', r; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'rows') x WHERE (x->>'year')::int = 2026 AND (x->>'tons')::numeric = 1.5) THEN RAISE EXCEPTION 'kg to tons wrong: %', r; END IF;
  r := public.get_paper_analysis_v1('2025-01-01', '2026-12-31', '');
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(r->'rows') x WHERE x->>'paper_type' = 'לא נייר הדפסה') OR (r#>>'{coverage,paperLines}')::int <> 3 THEN RAISE EXCEPTION 'exclusion or non-paper leaked: %', r; END IF;
  added := public.refresh_paper_item_catalog();
  IF added <> 0 OR NOT (SELECT needs_confirmation AND gsm = 115 AND paper_type = 'כרומו מט' FROM public.paper_item_catalog WHERE item_code = 'QA-P1') THEN RAISE EXCEPTION 'catalog seed wrong'; END IF;
  UPDATE public.paper_item_catalog SET paper_type = 'כרומו מט מאושר', needs_confirmation = false, source = 'manual' WHERE item_code = 'QA-P1';
  PERFORM public.refresh_paper_item_catalog();
  IF (SELECT paper_type FROM public.paper_item_catalog WHERE item_code = 'QA-P1') <> 'כרומו מט מאושר' THEN RAISE EXCEPTION 'refresh overwrote a confirmed row'; END IF;
END $test$;
SELECT 'PASS: landed cost (deposit, override, dated default, final, missing rate, audit, RBAC) and paper analysis (units, tons, exclusions, catalog)' AS result;
ROLLBACK;
