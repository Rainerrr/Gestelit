\set ON_ERROR_STOP 1
SET client_min_messages=warning;
CREATE TEMP TABLE b_lines AS SELECT jsonb_agg(jsonb_build_object('bina_id',bina_id,'data',data||jsonb_build_object('Mhir',(random()*100)::int::text))) j FROM (SELECT bina_id,data FROM bina_heshsapaknigrar ORDER BY bina_id DESC LIMIT 100) s;
CREATE TEMP TABLE b_heads AS SELECT jsonb_agg(jsonb_build_object('bina_id',bina_id,'data',data||jsonb_build_object('ShemSapak','ספק חדש '||bina_id))) j FROM (SELECT bina_id,data FROM bina_heshsapakrashi ORDER BY bina_id DESC LIMIT 100) s;
BEGIN;
SELECT gen.measure(:'run','R0 refresh, nothing changed', 'SELECT refresh_procurement_invoice_lines()', 1);
SELECT gen.measure(:'run','I5 ingest heshsapaknigrar 100 changed', format('SELECT sync_bina_changed_rows(%L, %L::jsonb)', 'bina_heshsapaknigrar', (SELECT j FROM b_lines)), 1);
SELECT gen.measure(:'run','I6 ingest heshsapakrashi 100 changed', format('SELECT sync_bina_changed_rows(%L, %L::jsonb)', 'bina_heshsapakrashi', (SELECT j FROM b_heads)), 1);
SELECT gen.measure(:'run','R1 refresh after 100 lines + 100 headers changed', 'SELECT refresh_procurement_invoice_lines()', 1);
SELECT gen.measure(:'run','R2 paper catalog alone', 'SELECT refresh_paper_item_catalog()', 1);
SELECT label, ms, shared_hit, shared_read, temp_read, temp_written FROM gen.results WHERE run=:'run' AND label ~ '^(R|I5|I6)' ORDER BY label;
CREATE TEMP TABLE snap_mat AS SELECT * FROM mart_procurement_invoice_lines_mat;
ROLLBACK;
