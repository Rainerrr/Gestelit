-- Synthetic production-like volumes for the disk-IO study. LOCAL ONLY (never production): run on a copy of the
-- production schema, e.g. createdb io_perf -T prod_rehearsal6; psql -d io_perf -f gen-volumes.sql (~2.3 GB, a few minutes).
-- Then: psql -f measure.sql; psql -v run=before -f bench.sql (and bench-ingest.sql, bench-refresh.sql).
\set ON_ERROR_STOP 1
SET client_min_messages = warning;
CREATE SCHEMA IF NOT EXISTS gen;
CREATE OR REPLACE FUNCTION gen.heb(seed int) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT (ARRAY['דפוס','הוצאת','מפעלי','סטודיו','חברת','קבוצת','משרד','בית','רשת','מרכז'])[1 + abs(seed) % 10] || ' ' ||
         (ARRAY['אלון','ברק','גל','דקל','הדר','ורד','זיו','חן','טל','יעל','כרמל','לביא','מור','נוי','סהר','עומר','פז','צור','קדם','רימון','שקד','תמר','אורן','גפן','ארז'])[1 + abs(seed / 10) % 25] ||
         CASE WHEN seed % 3 = 0 THEN ' בע"מ' WHEN seed % 3 = 1 THEN ' ' || (ARRAY['ושות''','הפקות','שיווק','תעשיות','סחר','אחזקות'])[1 + abs(seed / 250) % 6] ELSE ' ' || (abs(seed) % 97)::text END
$$;
CREATE OR REPLACE FUNCTION gen.item(seed int) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT (ARRAY['נייר כרומו מט','נייר אופסט','קרטון דופלקס','למינציה מט','למינציה מבריק','דיו שחור','פלטות CTP','נייר מדבקה','קרטון ביצוע','שירות כריכה'])[1 + abs(seed) % 10] || ' ' ||
         (ARRAY['70X100','64*90','משקל 80','115 גר','50X70','A4','300 גר','100X70'])[1 + abs(seed / 10) % 8]
$$;
-- ~120 filler keys, ~2.6 KB of JSON text: half empty or zero like BINA, the rest varied.
CREATE TABLE IF NOT EXISTS gen.filler(id int PRIMARY KEY, doc jsonb);
TRUNCATE gen.filler;
INSERT INTO gen.filler
SELECT f, (SELECT jsonb_object_agg('Sade' || lpad(i::text, 3, '0'),
         CASE i % 6 WHEN 0 THEN to_jsonb(''::text) WHEN 1 THEN to_jsonb('0'::text)
           WHEN 2 THEN to_jsonb(substr(md5(f::text || '-' || i), 1, 6 + i % 20))
           WHEN 3 THEN to_jsonb(((f * 7919 + i * 104729) % 100000)::text)
           WHEN 4 THEN to_jsonb(to_char(timestamp '2020-01-01' + ((f * 13 + i) % 2000) * interval '1 day', 'YYYY-MM-DD"T"HH24:MI:SS'))
           ELSE to_jsonb(gen.heb(f + i)) END)
         FROM generate_series(1, 120) i)
FROM generate_series(0, 499) f;

-- Work orders: 30,000 over six years (BINA MisparDFHazmana 70001..100000), 2,500 customers 1001..3500.
INSERT INTO public.bina_dfhazmrashi(bina_id, data, source_updated_at, synced_at)
SELECT w::text, (SELECT doc FROM gen.filler WHERE id = w % 500) || jsonb_build_object(
  'MisparDFHazmana', w, 'KodLako', 1001 + (w * 7) % 2500, 'ShemLako', gen.heb(1001 + (w * 7) % 2500),
  'Koteret', 'הזמנה ' || w || ' ' || gen.item(w), 'HazmanatLako', 'PO-' || (w * 3 % 99991),
  'Status', (w % 5)::text, 'Status1', (ARRAY['פתוחה','בייצור','הושלמה','נשלחה','בוטלה'])[1 + w % 5],
  'Kamut', (100 + (w * 37) % 50000)::text,
  'TarikRishum', to_char(d, 'YYYY-MM-DD"T"HH24:MI:SS'), 'TarikKabala', to_char(d, 'YYYY-MM-DD"T"HH24:MI:SS'),
  'TarikAspaka', to_char(d + (7 + w % 14) * interval '1 day', 'YYYY-MM-DD"T"HH24:MI:SS'), 'IrLako', (ARRAY['תל אביב','חיפה','ירושלים','באר שבע','נתניה'])[1 + w % 5]),
  d, now() - (w % 720) * interval '1 hour'
FROM generate_series(70001, 100000) w, LATERAL (SELECT timestamp '2021-01-01' + (w - 70001) * interval '1 minute' * 101.5 AS d) t;

CREATE OR REPLACE FUNCTION gen.station(p_table text, p_per_order numeric, p_record boolean) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  EXECUTE format($q$
    INSERT INTO public.%I(bina_id, data, source_updated_at, synced_at)
    SELECT CASE WHEN %L THEN (n * 10 + k)::text ELSE w || '-' || k END,
      (SELECT doc FROM gen.filler WHERE id = (w + k * 17) %% 500) || jsonb_build_object('MisparRashi', w, 'MisparAvoda', k, 'RecordId', n * 10 + k,
       'KodParit', 'P' || (w %% 3000), 'ShemAvoda', gen.item(w + k), 'TeorParit', gen.item(w * k), 'Kamut', (100 + (w * k) %% 9000)::text,
       'KamutBafoal', (90 + (w * k) %% 9000)::text, 'Mekona', 'מכונה ' || (1 + (w + k) %% 14), 'ShemLako', gen.heb(1001 + (w * 7) %% 2500),
       'TarikKabala', to_char(timestamp '2021-01-01' + (w - 70001) * interval '101.5 minute', 'YYYY-MM-DD"T"HH24:MI:SS'),
       'TarikStart', to_char(timestamp '2021-01-02' + (w - 70001) * interval '101.5 minute', 'YYYY-MM-DD"T"HH24:MI:SS'),
       'TarikEnd', to_char(timestamp '2021-01-03' + (w - 70001) * interval '101.5 minute', 'YYYY-MM-DD"T"HH24:MI:SS'),
       'Status', (k %% 3)::text),
      NULL, now() - ((w + k) %% 720) * interval '1 hour'
    FROM generate_series(1, (30000 * %s)::int) n,
      LATERAL (SELECT 70001 + (n - 1) %% 30000 AS w, 1 + (n - 1) / 30000 AS k) x
  $q$, p_table, p_record, p_per_order);
END $f$;
SELECT gen.station('bina_dfhazmgimur', 2, false);
SELECT gen.station('bina_dfhazmmontage', 1.5, false);
SELECT gen.station('bina_dfhazmglyonot', 1, false);
SELECT gen.station('bina_dfhazmgrafika', 0.8, false);
SELECT gen.station('bina_dfhazmnigrar', 0.5, true);
SELECT gen.station('bina_dfhazmkirkia', 0.17, false);
SELECT gen.station('bina_dfhazmkedam', 0.17, false);
SELECT gen.station('bina_dfshelita', 2.2, true);
SELECT gen.station('bina_dfmlay', 0.35, false);

-- Customer invoices (30k) + lines (60k); deliveries (30k) + lines (60k).
INSERT INTO public.bina_heshbonitrashi(bina_id, data, source_updated_at, synced_at)
SELECT i || '-' || y, (SELECT doc FROM gen.filler WHERE id = i % 500) || jsonb_build_object('MisparHeshbonit', i, 'ShnatAvoda', y,
  'KodLako', c, 'ShemLako', CASE WHEN i % 97 = 0 THEN '??? ???' ELSE gen.heb(c) END, 'MisparHazmana', 70001 + (i * 11) % 30000, 'MisparMishloah', i,
  'TarikHeshbonit', to_char(d, 'YYYY-MM-DD"T"HH24:MI:SS'), 'TarikPiraon', to_char(d + interval '60 days', 'YYYY-MM-DD"T"HH24:MI:SS'),
  'SahSofi', round((500 + (i * 7919) % 90000) / 1.17, 2)::text, 'Mam', round((500 + (i * 7919) % 90000) * 0.17 / 1.17, 2)::text,
  'SahhacolSofi', (500 + (i * 7919) % 90000)::text, 'Soken', (ARRAY['דני','מירב','יוסי','רונית','אבי','שירה','משה','נועה'])[1 + i % 8], 'Shulam', (i % 2)::text,
  'IrLako', (ARRAY['תל אביב','חיפה','ירושלים'])[1 + i % 3]), d, now() - (i % 700) * interval '1 hour'
FROM generate_series(1, 30000) i, LATERAL (SELECT 1001 + (i * 13) % 2500 AS c, timestamp '2021-01-01' + i * interval '101 minute' AS d) t, LATERAL (SELECT extract(year FROM t.d)::int AS y) yy;
INSERT INTO public.bina_heshbonitnigrar(bina_id, data, synced_at)
SELECT n::text, (SELECT doc FROM gen.filler WHERE id = n % 500) || jsonb_build_object('RecordID', n, 'MisparHeshbonit', 1 + (n - 1) / 2, 'KodParit', 'P' || n % 3000,
  'TeorParit', gen.item(n), 'Kamut', (1 + n % 500)::text, 'Mhir', (1 + n % 90)::text, 'Sahacol', ((1 + n % 500) * (1 + n % 90))::text), now() - (n % 700) * interval '1 hour'
FROM generate_series(1, 60000) n;
INSERT INTO public.bina_mishloahrashi(bina_id, data, source_updated_at, synced_at)
SELECT i || '-' || y, (SELECT doc FROM gen.filler WHERE id = (i + 3) % 500) || jsonb_build_object('MisparMishloah', i, 'ShnatAvoda', y, 'KodLako', c,
  'ShemLako', gen.heb(c), 'MisparHazmana', 70001 + (i * 11) % 30000, 'MisparHeshbonit', i, 'TarikMishloah', to_char(d, 'YYYY-MM-DD"T"HH24:MI:SS'),
  'NishlahBeTarik', to_char(d, 'YYYY-MM-DD"T"HH24:MI:SS'), 'Nitkabel', (i % 2)::text, 'HevratMishloah', 'שליח ' || i % 6, 'MishloahMispar', 'TR' || i,
  'SahhacolSofi', (500 + (i * 7919) % 90000)::text, 'IrLako', 'חיפה'), d, now() - (i % 700) * interval '1 hour'
FROM generate_series(1, 30000) i, LATERAL (SELECT 1001 + (i * 13) % 2500 AS c, timestamp '2021-01-01' + i * interval '101 minute' AS d) t, LATERAL (SELECT extract(year FROM t.d)::int AS y) yy;
INSERT INTO public.bina_mishloahnigrar(bina_id, data, synced_at)
SELECT n::text, (SELECT doc FROM gen.filler WHERE id = (n + 7) % 500) || jsonb_build_object('RecordID', n, 'MisparMishloah', 1 + (n - 1) / 2, 'KodParit', 'P' || n % 3000,
  'TeorParit', gen.item(n), 'Kamut', (1 + n % 500)::text), now() - (n % 700) * interval '1 hour'
FROM generate_series(1, 60000) n;

-- Suppliers 5001..5600: invoices (20k) + lines (50k); goods receipts (25k) + lines; requests; debts.
INSERT INTO public.bina_heshsapakrashi(bina_id, data, source_updated_at, synced_at)
SELECT i || '-' || y, (SELECT doc FROM gen.filler WHERE id = (i + 11) % 500) || jsonb_build_object('MisparHeshSapak', i, 'ShnatAvoda', y, 'KodSapak', s,
  'ShemSapak', 'ספק ' || gen.heb(s), 'Tarik', to_char(d, 'YYYY-MM-DD"T"HH24:MI:SS'), 'TarikPiraon', to_char(d + interval '45 days', 'YYYY-MM-DD"T"HH24:MI:SS'),
  'MatbeaMatah', CASE WHEN i % 10 = 0 THEN 'USD' WHEN i % 23 = 0 THEN 'EUR' ELSE '' END, 'SahSofi', (100 + i % 40000)::text, 'Mam', '0',
  'SahhacolSofi', (117 + i % 40000)::text, 'Email', 's' || s || '@example.test'), d, now() - (i % 700) * interval '1 hour'
FROM generate_series(1, 20000) i, LATERAL (SELECT 5001 + (i * 17) % 600 AS s, timestamp '2021-01-01' + i * interval '152 minute' AS d) t, LATERAL (SELECT extract(year FROM t.d)::int AS y) yy;
INSERT INTO public.bina_heshsapaknigrar(bina_id, data, synced_at)
SELECT n::text, (SELECT doc FROM gen.filler WHERE id = (n + 5) % 500) - ARRAY(SELECT 'Sade' || lpad(g::text, 3, '0') FROM generate_series(41, 120) g)
  || jsonb_build_object('RecordID', n, 'KodSug', inv::text, 'ShnatAvoda', h.data->'ShnatAvoda', 'KodSapak', h.data->'KodSapak',
  'KodParit', CASE WHEN n % 9 = 0 THEN '_' WHEN n % 4 = 0 THEN '500.' || lpad((60 + n % 250)::text, 3, '0') || '.' || lpad((50 + n % 50)::text, 3, '0') || '.' || lpad((35 + n % 35)::text, 3, '0') ELSE 'I' || (n * 7) % 3000 END,
  'TeorParit', gen.item(n), 'Kamut', CASE WHEN n % 9 = 0 THEN '0' ELSE (1 + n % 800)::text END, 'Mhir', CASE WHEN n % 9 = 0 THEN '0' ELSE (1 + n % 120)::text END,
  'Sahacol', CASE WHEN n % 9 = 0 THEN '0' ELSE ((1 + n % 800) * (1 + n % 120))::text END, 'Yehida', CASE WHEN n % 5 = 0 THEN 'ק"ג' ELSE '' END, 'Matbea', ''),
  now() - (n % 700) * interval '1 hour'
FROM generate_series(1, 50000) n, LATERAL (SELECT 1 + (n - 1) * 20000 / 50000 AS inv) x JOIN public.bina_heshsapakrashi h ON h.data->>'MisparHeshSapak' = x.inv::text;
INSERT INTO public.bina_tovinrashi(bina_id, data, source_updated_at, synced_at)
SELECT i::text, (SELECT doc FROM gen.filler WHERE id = (i + 13) % 500) || jsonb_build_object('MisparTovin', i, 'ShnatAvoda', 2021 + i / 5000, 'KodSapak', 5001 + (i * 17) % 600,
  'ShemSapak', 'ספק ' || gen.heb(5001 + (i * 17) % 600), 'TarikTovin', to_char(timestamp '2021-01-01' + i * interval '121 minute', 'YYYY-MM-DD"T"HH24:MI:SS'),
  'TarikAspaka', to_char(timestamp '2021-01-05' + i * interval '121 minute', 'YYYY-MM-DD"T"HH24:MI:SS'), 'Status1', 'נקלט', 'MisparHazmana', 70001 + i % 30000,
  'SahhacolSofi', (100 + i % 20000)::text), timestamp '2021-01-01' + i * interval '121 minute', now() - (i % 700) * interval '1 hour'
FROM generate_series(1, 25000) i;
INSERT INTO public.bina_tovinnigrar(bina_id, data, synced_at)
SELECT n::text, (SELECT doc FROM gen.filler WHERE id = (n + 19) % 500) || jsonb_build_object('RecordID', n, 'MisparTovin', 1 + (n - 1) % 25000, 'KodParit', 'I' || n % 3000, 'Kamut', (1 + n % 400)::text), now() - (n % 700) * interval '1 hour'
FROM generate_series(1, 25000) n;
INSERT INTO public.bina_bakashanigrar(bina_id, data, synced_at)
SELECT n::text, (SELECT doc FROM gen.filler WHERE id = (n + 23) % 500) || jsonb_build_object('RecordID', n, 'ShnatAvoda', 2021 + n / 2000, 'KodSapak', 5001 + (n * 17) % 600, 'ShemSapak', 'ספק ' || gen.heb(5001 + (n * 17) % 600),
  'KodParit', 'I' || n % 3000, 'TeorParit', gen.item(n), 'Kamut', (1 + n % 400)::text, 'Notar', (n % 5 * 10)::text, 'Mhir', (1 + n % 50)::text, 'Sahacol', ((1 + n % 400) * (1 + n % 50))::text, 'Matbea', '', 'Mahsan', '1'),
  now() - (n % 700) * interval '1 hour'
FROM generate_series(1, 10000) n;
INSERT INTO public.bina_hovot(bina_id, data, source_updated_at, synced_at)
SELECT n::text, (SELECT doc FROM gen.filler WHERE id = (n + 29) % 500) || jsonb_build_object('Sug', 1 + n % 3, 'KodSapak', 5001 + (n * 17) % 600, 'ShemSapak', CASE WHEN n % 211 = 0 THEN 'ספק ???' ELSE 'ספק ' || gen.heb(5001 + (n * 17) % 600) END,
  'Asmakta', 'A' || n, 'TarikRishum', to_char(timestamp '2022-01-01' + n * interval '150 minute', 'YYYY-MM-DD"T"HH24:MI:SS'), 'TarikPiraon', to_char(timestamp '2022-03-01' + n * interval '150 minute', 'YYYY-MM-DD"T"HH24:MI:SS'),
  'Schome', (100 + n % 9000)::text, 'Ytra', (n % 3 * 100)::text, 'Matbea', CASE WHEN n % 7 = 0 THEN NULL ELSE 'ILS' END),
  timestamp '2022-01-01' + n * interval '150 minute', now() - (n % 700) * interval '1 hour'
FROM generate_series(1, 10000) n;
INSERT INTO public.bina_tnuotmlay(bina_id, data, synced_at)
SELECT n::text, (SELECT doc FROM gen.filler WHERE id = (n + 31) % 500) || jsonb_build_object('RecordId', n, 'Makat', 'I' || n % 3000, 'Kamut', (n % 50)::text), now() - (n % 700) * interval '1 hour' FROM generate_series(1, 10000) n;
INSERT INTO public.bina_mismahim(bina_id, data, synced_at)
SELECT n::text, (SELECT doc FROM gen.filler WHERE id = (n + 37) % 500) || jsonb_build_object('RecordId', n), now() - (n % 700) * interval '1 hour' FROM generate_series(1, 5000) n;
INSERT INTO public.bina_tmsapaknigrar(bina_id, data, synced_at)
SELECT n::text, (SELECT doc FROM gen.filler WHERE id = (n + 41) % 500) || jsonb_build_object('RecordID', n), now() - (n % 700) * interval '1 hour' FROM generate_series(1, 5000) n;
INSERT INTO public.bina_sqllogins(bina_id, data, synced_at)
SELECT n::text, jsonb_build_object('recordid', n, 'SLoginTime', to_char(now() - n * interval '1 hour', 'YYYY-MM-DD"T"HH24:MI:SS')), now() FROM generate_series(1, 2000) n;

-- Client index (2,300 of 2,500 customers), sales users, activity logs (20k), local clients.
INSERT INTO public.bina_client_index(customer_code, customer_name, customer_group, status, bookkeeping_no, salesperson, opened_at, source_filename, source_updated_at)
SELECT c, gen.heb(c), (ARRAY['דפוס','פרסום','מוסדות','קמעונאות'])[1 + c % 4], 'פעיל', 'B' || c, (ARRAY['דני','מירב','יוסי','רונית','אבי','שירה','משה','נועה'])[1 + c % 8],
  date '2015-01-01' + c, 'clients.xlsx', now() - interval '20 days'
FROM generate_series(1001, 3300) c;
INSERT INTO public.sales_users(email, full_name, password_hash, portal_role)
SELECT 'rep' || u || '@example.test', (ARRAY['דני','מירב','יוסי','רונית','אבי','שירה','משה','נועה','גיל','ליאת','רן','אורית'])[u], 'x', CASE WHEN u = 1 THEN 'admin' ELSE 'sales' END
FROM generate_series(1, 12) u;
INSERT INTO public.pending_bina_clients(customer_name, customer_group, created_by_sales_user, sync_status)
SELECT 'לקוח חדש ' || gen.heb(9000 + n), 'דפוס', (SELECT id FROM public.sales_users ORDER BY email LIMIT 1 OFFSET n % 12), (ARRAY['pending','ready','failed'])[1 + n % 3]
FROM generate_series(1, 120) n;
INSERT INTO public.sales_activity_logs(event_type, event_at, salesperson, customer_name, customer_code, raw_note, estimated_revenue, actual_revenue, status, sales_user_id, local_client_id, contact_occurred)
SELECT (ARRAY['sale','meeting','call','lead','follow_up','email'])[1 + n % 6], now() - (n % 730) * interval '1 day' - (n % 24) * interval '1 hour',
  u.full_name, CASE WHEN n % 40 = 0 THEN p.customer_name ELSE gen.heb(1001 + (n * 31) % 2500) END, CASE WHEN n % 40 = 0 THEN NULL ELSE 1001 + (n * 31) % 2500 END,
  'שיחה עם הלקוח על הזמנה ' || n || '. ' || repeat('פרטים נוספים. ', n % 8), CASE WHEN n % 3 = 0 THEN (n % 50) * 1000 END, CASE WHEN n % 7 = 0 THEN (n % 30) * 500 END,
  (ARRAY['new','open','follow_up','won','lost','done'])[1 + n % 6], u.id, CASE WHEN n % 40 = 0 THEN p.id END, n % 2 = 0
FROM generate_series(1, 20000) n
JOIN LATERAL (SELECT id, full_name FROM public.sales_users ORDER BY email LIMIT 1 OFFSET n % 12) u ON true
JOIN LATERAL (SELECT id, customer_name FROM public.pending_bina_clients ORDER BY customer_name LIMIT 1 OFFSET n % 120) p ON true;

-- Gestelit jobs for the newest 4,000 work orders, 2-3 items each, progress.
INSERT INTO public.jobs(job_number, customer_name, description, due_date)
SELECT w::text, gen.heb(1001 + (w * 7) % 2500), 'עבודה ' || w, date '2026-01-01' + (w % 340) FROM generate_series(96001, 100000) w;
INSERT INTO public.job_items(job_id, planned_quantity, name, is_active)
SELECT j.id, 100 + (k * 37 + j.job_number::int) % 5000, 'פריט ' || k, k < 3 OR j.job_number::int % 5 <> 0 FROM public.jobs j, generate_series(1, 3) k WHERE k <= 2 + j.job_number::int % 2;
INSERT INTO public.job_item_progress(job_item_id, completed_good, completed_scrap)
SELECT id, planned_quantity / 2, 3 FROM public.job_items;

-- Sync observability: 45 days of hourly runs, ~300 batch POSTs per hour (~320k runs).
INSERT INTO public.bina_sync_runs(id, source_synced_at, received_at, finished_at, status, sync_mode, extractor_version, max_recent_orders, table_count, sent_count, upserted_count, metadata, created_at)
SELECT md5('run' || n)::uuid, t, t, t + interval '2 seconds', 'success', 'recent_window', 'bina-sync-stable-groups-20261123', 2000, 1, 200, 200,
  jsonb_build_object('source_table', c.source_table, 'batch_offset', (n % 30) * 200, 'batch_size', 200, 'database', 'BinaW1'), t
FROM generate_series(1, 320000) n, LATERAL (SELECT now() - (320000 - n) * interval '12 seconds' AS t) tt,
  LATERAL (SELECT source_table FROM public.bina_source_contracts ORDER BY source_table LIMIT 1 OFFSET n % 24) c;
INSERT INTO public.bina_sync_table_runs(run_id, source_table, storage_table, status, sent_count, upserted_count, source_min_key, source_max_key, source_min_date, source_max_date, metadata, created_at)
SELECT r.id, r.metadata->>'source_table', c.storage_table, 'success', 200, 200, '1000', '9999', r.created_at - interval '3 years', r.created_at,
  jsonb_build_object('changed', 0, 'unchanged', 200, 'upserted_count_semantics', 'accepted source rows, including unchanged'), r.created_at
FROM public.bina_sync_runs r JOIN public.bina_source_contracts c ON c.source_table = r.metadata->>'source_table';
INSERT INTO public.bina_sync_log(synced_at, results, created_at)
SELECT COALESCE(source_synced_at, created_at), jsonb_build_object(COALESCE(metadata->>'source_table', 'DFHazmRashi'), jsonb_build_object('upserted', 200, 'changed', 0, 'unchanged', 200)), created_at FROM public.bina_sync_runs;

REFRESH MATERIALIZED VIEW public.mart_procurement_invoice_lines_mat;
SELECT public.refresh_paper_item_catalog();
VACUUM ANALYZE;
