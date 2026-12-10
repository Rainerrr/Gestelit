-- Incremental procurement lines == full recompute, through every kind of source change (rolled back at the end).
\set ON_ERROR_STOP 1
SET client_min_messages = warning;
BEGIN;
-- 1. 100 lines re-priced, 2. 100 headers renamed (through the real ingest RPC, as the sync does).
SELECT sync_bina_changed_rows('bina_heshsapaknigrar', (SELECT jsonb_agg(jsonb_build_object('bina_id', bina_id, 'data', data || jsonb_build_object('Mhir', '777'))) FROM (SELECT bina_id, data FROM bina_heshsapaknigrar ORDER BY bina_id DESC LIMIT 100) s));
SELECT sync_bina_changed_rows('bina_heshsapakrashi', (SELECT jsonb_agg(jsonb_build_object('bina_id', bina_id, 'data', data || jsonb_build_object('ShemSapak', 'ספק שונה ' || bina_id))) FROM (SELECT bina_id, data FROM bina_heshsapakrashi ORDER BY bina_id DESC LIMIT 100) s));
-- 3. A duplicate header for an existing invoice key: its lines must leave the stored lines.
SELECT sync_bina_changed_rows('bina_heshsapakrashi', (SELECT jsonb_agg(jsonb_build_object('bina_id', 'DUP-' || bina_id, 'data', data)) FROM (SELECT bina_id, data FROM bina_heshsapakrashi ORDER BY bina_id LIMIT 3) s));
-- 4. A line moved to another invoice, 5. a line deleted, 6. a new invoice with two lines.
UPDATE bina_heshsapaknigrar SET data = data || jsonb_build_object('KodSug', (SELECT data->>'MisparHeshSapak' FROM bina_heshsapakrashi ORDER BY bina_id OFFSET 500 LIMIT 1), 'ShnatAvoda', (SELECT data->'ShnatAvoda' FROM bina_heshsapakrashi ORDER BY bina_id OFFSET 500 LIMIT 1), 'KodSapak', (SELECT data->'KodSapak' FROM bina_heshsapakrashi ORDER BY bina_id OFFSET 500 LIMIT 1)) WHERE bina_id = (SELECT min(bina_id) FROM bina_heshsapaknigrar);
DELETE FROM bina_heshsapaknigrar WHERE bina_id = (SELECT max(bina_id) FROM bina_heshsapaknigrar WHERE bina_id LIKE '2%');
SELECT sync_bina_changed_rows('bina_heshsapakrashi', jsonb_build_array(jsonb_build_object('bina_id', 'NEW-1', 'data', jsonb_build_object('MisparHeshSapak', 999001, 'ShnatAvoda', 2026, 'KodSapak', 5001, 'ShemSapak', 'ספק חדש', 'Tarik', '2026-12-01T00:00:00'))));
SELECT sync_bina_changed_rows('bina_heshsapaknigrar', jsonb_build_array(
  jsonb_build_object('bina_id', 'NEW-L1', 'data', jsonb_build_object('KodSug', '999001', 'ShnatAvoda', 2026, 'KodSapak', 5001, 'KodParit', '500.080.090.064', 'TeorParit', 'נייר חדש 64*90', 'Kamut', '10', 'Mhir', '5', 'Sahacol', '50')),
  jsonb_build_object('bina_id', 'NEW-L2', 'data', jsonb_build_object('KodSug', '999001', 'ShnatAvoda', 2026, 'KodSapak', 5001, 'KodParit', 'X1', 'TeorParit', 'פריט', 'Kamut', '1', 'Mhir', '2', 'Sahacol', '2'))));
SELECT count(*) AS queued FROM procurement_invoice_lines_queue;
SELECT refresh_procurement_invoice_lines() - 'refreshedAt' - 'durationMs' AS incremental;
SELECT count(*) AS queued_after FROM procurement_invoice_lines_queue;
-- The stored lines now equal the live view exactly, and a full rebuild finds nothing to change.
SELECT
  (SELECT count(*) FROM (SELECT bina_id, item_code, item_name, unit, quantity, unit_price, line_amount, currency, supplier_code, supplier_name, invoice_no, work_year, invoice_at, quarter, synced_at FROM mart_procurement_invoice_lines_mat
     EXCEPT ALL SELECT * FROM mart_procurement_invoice_lines) x) AS stored_not_in_view,
  (SELECT count(*) FROM (SELECT * FROM mart_procurement_invoice_lines
     EXCEPT ALL SELECT bina_id, item_code, item_name, unit, quantity, unit_price, line_amount, currency, supplier_code, supplier_name, invoice_no, work_year, invoice_at, quarter, synced_at FROM mart_procurement_invoice_lines_mat) x) AS view_not_stored;
SELECT rebuild_procurement_invoice_lines() AS full_rebuild_should_change_nothing;
ROLLBACK;
