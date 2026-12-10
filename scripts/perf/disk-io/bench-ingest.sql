\set ON_ERROR_STOP 1
SET client_min_messages=warning;
CREATE TEMP TABLE batch_same AS SELECT jsonb_agg(jsonb_build_object('bina_id',bina_id,'data',data)) j FROM (SELECT bina_id,data FROM bina_dfhazmgimur ORDER BY bina_id DESC LIMIT 100) s;
CREATE TEMP TABLE batch_chg AS SELECT jsonb_agg(jsonb_build_object('bina_id',bina_id,'data',data||jsonb_build_object('Sade001',md5(random()::text)))) j FROM (SELECT bina_id,data FROM bina_dfhazmgimur ORDER BY bina_id LIMIT 100) s;
CREATE TEMP TABLE batch_rashi AS SELECT jsonb_agg(jsonb_build_object('bina_id',bina_id,'data',data||jsonb_build_object('Sade001',md5(random()::text)))) j FROM (SELECT bina_id,data FROM bina_dfhazmrashi ORDER BY bina_id LIMIT 100) s;
CREATE TEMP TABLE batch_rashi_same AS SELECT jsonb_agg(jsonb_build_object('bina_id',bina_id,'data',data)) j FROM (SELECT bina_id,data FROM bina_dfhazmrashi ORDER BY bina_id DESC LIMIT 100) s;
SELECT gen.measure(:'run','I1 ingest gimur 100 unchanged', format('SELECT sync_bina_changed_rows(%L, %L::jsonb)', 'bina_dfhazmgimur', (SELECT j FROM batch_same)), 3);
SELECT gen.measure(:'run','I3 ingest rashi 100 unchanged', format('SELECT sync_bina_changed_rows(%L, %L::jsonb)', 'bina_dfhazmrashi', (SELECT j FROM batch_rashi_same)), 3);
BEGIN;
SELECT gen.measure(:'run','I2 ingest gimur 100 changed', format('SELECT sync_bina_changed_rows(%L, %L::jsonb)', 'bina_dfhazmgimur', (SELECT j FROM batch_chg)), 1);
SELECT gen.measure(:'run','I4 ingest rashi 100 changed', format('SELECT sync_bina_changed_rows(%L, %L::jsonb)', 'bina_dfhazmrashi', (SELECT j FROM batch_rashi)), 1);
SELECT label, ms, shared_hit, shared_read, temp_read, temp_written FROM gen.results WHERE run=:'run' AND label LIKE 'I_ ingest%changed' ORDER BY label;
ROLLBACK;
SELECT label, ms, shared_hit, shared_read, temp_read, temp_written FROM gen.results WHERE run=:'run' AND label LIKE 'I%' ORDER BY label;
