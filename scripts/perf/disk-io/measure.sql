-- gen.measure(label, sql): EXPLAIN (ANALYZE, BUFFERS) summary of one statement at production work_mem.
CREATE SCHEMA IF NOT EXISTS gen;
CREATE TABLE IF NOT EXISTS gen.results(run text, label text, ms numeric, shared_hit bigint, shared_read bigint, temp_read bigint, temp_written bigint, at timestamptz DEFAULT clock_timestamp());
CREATE OR REPLACE FUNCTION gen.measure(p_run text, p_label text, p_sql text, p_reps int DEFAULT 3) RETURNS void LANGUAGE plpgsql AS $$
DECLARE j json; p json; best numeric; i int; ms numeric;
BEGIN
  PERFORM set_config('work_mem', '2184kB', true);
  FOR i IN 1..p_reps LOOP
    EXECUTE 'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' || p_sql INTO j;
    p := j->0->'Plan';
    ms := (j->0->>'Execution Time')::numeric + (j->0->>'Planning Time')::numeric;
    IF best IS NULL OR ms < best THEN
      best := ms;
      DELETE FROM gen.results WHERE run = p_run AND label = p_label;
      INSERT INTO gen.results(run, label, ms, shared_hit, shared_read, temp_read, temp_written)
      VALUES (p_run, p_label, round(ms, 1), (p->>'Shared Hit Blocks')::bigint, (p->>'Shared Read Blocks')::bigint,
              (p->>'Temp Read Blocks')::bigint, (p->>'Temp Written Blocks')::bigint);
    END IF;
  END LOOP;
END $$;
