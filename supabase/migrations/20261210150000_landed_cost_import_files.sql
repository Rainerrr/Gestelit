-- Landed cost v1 (plan 3.3, R7/D4): import files, manual cost lines, dated defaults.
-- Formula: goods + port release (default % unless the file overrides it) + freight
-- (default per 25 t unless overridden) + manual lines; refundable deposits are never cost.
-- Every write goes through an audited function; the app calls them with the service role.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='60s';

CREATE TABLE public.import_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference text NOT NULL CHECK (length(btrim(reference)) BETWEEN 1 AND 80),
  po_document_no text CHECK (po_document_no IS NULL OR length(btrim(po_document_no)) BETWEEN 1 AND 40),
  work_year integer CHECK (work_year IS NULL OR work_year BETWEEN 2000 AND 2100),
  supplier_code integer CHECK (supplier_code IS NULL OR supplier_code > 0),
  supplier_name text NOT NULL DEFAULT '' CHECK (length(supplier_name) <= 200),
  incoterm text CHECK (incoterm IS NULL OR incoterm IN ('FOB','CIF','CFR','EXW','FCA','DAP','DDP','OTHER')),
  origin_port text NOT NULL DEFAULT '' CHECK (length(origin_port) <= 120),
  paper_type text CHECK (paper_type IS NULL OR length(btrim(paper_type)) BETWEEN 1 AND 80),
  currency text NOT NULL DEFAULT 'USD' CHECK (currency IN ('ILS','USD','EUR','GBP','CNY')),
  fx_rate numeric CHECK (fx_rate IS NULL OR fx_rate > 0),
  fx_date date,
  total_tons numeric CHECK (total_tons IS NULL OR total_tons > 0),
  order_date date,
  status text NOT NULL DEFAULT 'estimated' CHECK (status IN ('estimated','final')),
  -- File-level override of the default port-release percentage. NULL = use the dated default.
  port_release_pct_override numeric CHECK (port_release_pct_override IS NULL OR port_release_pct_override BETWEEN 0 AND 100),
  notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 5000),
  created_by uuid REFERENCES public.sales_users(id),
  updated_by uuid REFERENCES public.sales_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX import_files_reference_key ON public.import_files (lower(btrim(reference)));
CREATE INDEX import_files_po_idx ON public.import_files (po_document_no, work_year) WHERE po_document_no IS NOT NULL;

CREATE TABLE public.import_cost_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  import_file_id uuid NOT NULL REFERENCES public.import_files(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('goods','port_release','freight','customs','broker','insurance','deposit','other')),
  -- estimated = entered at order time; final = actual amount after the invoice / broker demand arrived.
  stage text NOT NULL DEFAULT 'estimated' CHECK (stage IN ('estimated','final')),
  amount numeric NOT NULL CHECK (amount >= 0),
  currency text NOT NULL DEFAULT 'ILS' CHECK (currency IN ('ILS','USD','EUR','GBP','CNY')),
  fx_rate numeric CHECK (fx_rate IS NULL OR fx_rate > 0),
  fx_date date,
  is_refundable_deposit boolean NOT NULL DEFAULT false,
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','hashavshevet_import')),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
  position integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX import_cost_lines_file_idx ON public.import_cost_lines (import_file_id, position);

-- Append-only: a change is a new row with a later valid_from, so files dated
-- before it keep the value they were calculated with. Files with explicit
-- release/freight lines or a % override never use these values at all.
CREATE TABLE public.landed_cost_defaults (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  valid_from date NOT NULL UNIQUE,
  port_release_pct numeric NOT NULL CHECK (port_release_pct BETWEEN 0 AND 100),
  freight_amount_ils numeric NOT NULL CHECK (freight_amount_ils >= 0),
  freight_basis_tons numeric NOT NULL CHECK (freight_basis_tons > 0),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
  created_by uuid REFERENCES public.sales_users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.landed_cost_defaults (valid_from, port_release_pct, freight_amount_ils, freight_basis_tons, note)
VALUES ('2000-01-01', 4, 2600, 25, 'ברירת מחדל מהפגישה 8.12.2026: שחרור 4%, הובלה 2,600 ש"ח ל-25 טון');

CREATE TABLE public.import_file_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  import_file_id uuid,
  actor_id uuid REFERENCES public.sales_users(id),
  actor_role text NOT NULL,
  action text NOT NULL CHECK (action IN ('file_created','file_updated','default_added')),
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX import_file_audit_file_idx ON public.import_file_audit (import_file_id, created_at DESC);

ALTER TABLE public.import_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_cost_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.landed_cost_defaults ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_file_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.import_files, public.import_cost_lines, public.landed_cost_defaults, public.import_file_audit FROM anon, authenticated;
GRANT ALL ON public.import_files, public.import_cost_lines, public.landed_cost_defaults, public.import_file_audit TO service_role;
CREATE TRIGGER import_files_updated BEFORE UPDATE ON public.import_files
  FOR EACH ROW EXECUTE FUNCTION public.sales_foundation_set_updated_at();

-- Upsert a file and replace its cost lines in one audited transaction.
-- expected_updated_at must match for an update (optimistic concurrency).
CREATE OR REPLACE FUNCTION public.save_import_file(
  actor uuid, actor_role text, file jsonb, lines jsonb, expected_updated_at timestamptz DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_catalog AS $$
DECLARE
  target uuid := NULLIF(file->>'id','')::uuid;
  before_row public.import_files;
  before_lines jsonb;
  saved public.import_files;
BEGIN
  IF actor_role NOT IN ('admin','purchasing') THEN RAISE EXCEPTION 'IMPORT_WRITE_FORBIDDEN'; END IF;
  IF jsonb_typeof(lines) IS DISTINCT FROM 'array' OR jsonb_array_length(lines) > 200 THEN RAISE EXCEPTION 'INVALID_LINES'; END IF;
  IF target IS NULL THEN
    INSERT INTO public.import_files (reference, po_document_no, work_year, supplier_code, supplier_name, incoterm,
      origin_port, paper_type, currency, fx_rate, fx_date, total_tons, order_date, status, port_release_pct_override,
      notes, created_by, updated_by)
    VALUES (btrim(file->>'reference'), NULLIF(btrim(file->>'po_document_no'),''), (file->>'work_year')::integer,
      (file->>'supplier_code')::integer, COALESCE(file->>'supplier_name',''), NULLIF(file->>'incoterm',''),
      COALESCE(file->>'origin_port',''), NULLIF(btrim(file->>'paper_type'),''), COALESCE(file->>'currency','USD'),
      (file->>'fx_rate')::numeric, (file->>'fx_date')::date, (file->>'total_tons')::numeric, (file->>'order_date')::date,
      COALESCE(file->>'status','estimated'), (file->>'port_release_pct_override')::numeric,
      COALESCE(file->>'notes',''), actor, actor)
    RETURNING * INTO saved;
  ELSE
    SELECT * INTO before_row FROM public.import_files WHERE id = target FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'IMPORT_FILE_NOT_FOUND'; END IF;
    IF expected_updated_at IS NULL OR before_row.updated_at <> expected_updated_at THEN RAISE EXCEPTION 'STALE_RECORD'; END IF;
    SELECT COALESCE(jsonb_agg(to_jsonb(l) - 'id' - 'import_file_id' - 'created_at' ORDER BY position), '[]'::jsonb)
      INTO before_lines FROM public.import_cost_lines l WHERE import_file_id = target;
    UPDATE public.import_files SET reference = btrim(file->>'reference'),
      po_document_no = NULLIF(btrim(file->>'po_document_no'),''), work_year = (file->>'work_year')::integer,
      supplier_code = (file->>'supplier_code')::integer, supplier_name = COALESCE(file->>'supplier_name',''),
      incoterm = NULLIF(file->>'incoterm',''), origin_port = COALESCE(file->>'origin_port',''),
      paper_type = NULLIF(btrim(file->>'paper_type'),''), currency = COALESCE(file->>'currency','USD'),
      fx_rate = (file->>'fx_rate')::numeric, fx_date = (file->>'fx_date')::date,
      total_tons = (file->>'total_tons')::numeric, order_date = (file->>'order_date')::date,
      status = COALESCE(file->>'status','estimated'),
      port_release_pct_override = (file->>'port_release_pct_override')::numeric,
      notes = COALESCE(file->>'notes',''), updated_by = actor
    WHERE id = target RETURNING * INTO saved;
    DELETE FROM public.import_cost_lines WHERE import_file_id = target;
  END IF;
  INSERT INTO public.import_cost_lines (import_file_id, kind, stage, amount, currency, fx_rate, fx_date,
    is_refundable_deposit, source, note, position)
  SELECT saved.id, l->>'kind', COALESCE(l->>'stage','estimated'), (l->>'amount')::numeric, COALESCE(l->>'currency','ILS'),
    (l->>'fx_rate')::numeric, (l->>'fx_date')::date,
    COALESCE((l->>'is_refundable_deposit')::boolean, false) OR l->>'kind' = 'deposit',
    COALESCE(l->>'source','manual'), COALESCE(l->>'note',''), ordinality::integer
  FROM jsonb_array_elements(lines) WITH ORDINALITY AS x(l, ordinality);
  INSERT INTO public.import_file_audit (import_file_id, actor_id, actor_role, action, details)
  VALUES (saved.id, actor, actor_role, CASE WHEN target IS NULL THEN 'file_created' ELSE 'file_updated' END,
    jsonb_build_object('before', CASE WHEN target IS NULL THEN NULL ELSE to_jsonb(before_row) - 'updated_at' END,
      'before_lines', before_lines,
      'after', to_jsonb(saved) - 'updated_at', 'line_count', jsonb_array_length(lines)));
  RETURN saved.id;
END $$;

-- New dated default; never edits an existing row. Returns how many files without
-- overrides are dated on/after valid_from (so the screen can say who it affects).
CREATE OR REPLACE FUNCTION public.add_landed_cost_default(
  actor uuid, actor_role text, new_valid_from date, new_port_release_pct numeric,
  new_freight_amount_ils numeric, new_freight_basis_tons numeric, new_note text DEFAULT ''
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_catalog AS $$
DECLARE saved public.landed_cost_defaults; affected integer;
BEGIN
  IF actor_role NOT IN ('admin','purchasing') THEN RAISE EXCEPTION 'IMPORT_WRITE_FORBIDDEN'; END IF;
  INSERT INTO public.landed_cost_defaults (valid_from, port_release_pct, freight_amount_ils, freight_basis_tons, note, created_by)
  VALUES (new_valid_from, new_port_release_pct, new_freight_amount_ils, new_freight_basis_tons, COALESCE(new_note,''), actor)
  RETURNING * INTO saved;
  SELECT count(*) INTO affected FROM public.import_files f
  WHERE COALESCE(f.order_date, f.created_at::date) >= new_valid_from
    AND ((f.port_release_pct_override IS NULL AND NOT EXISTS (SELECT 1 FROM public.import_cost_lines l WHERE l.import_file_id = f.id AND l.kind = 'port_release'))
      OR NOT EXISTS (SELECT 1 FROM public.import_cost_lines l WHERE l.import_file_id = f.id AND l.kind = 'freight'));
  INSERT INTO public.import_file_audit (import_file_id, actor_id, actor_role, action, details)
  VALUES (NULL, actor, actor_role, 'default_added', to_jsonb(saved) || jsonb_build_object('files_dated_after', affected));
  RETURN jsonb_build_object('id', saved.id, 'filesDatedAfter', affected);
END $$;

-- Read model: one row per file with estimated and final columns side by side.
-- Each line is converted to ILS at its own rate (ILS = 1; else the line's rate;
-- else the file's rate when the currencies match). A missing rate makes the
-- component and the total NULL (never 0); refundable deposits are summed apart.
CREATE OR REPLACE FUNCTION public.get_landed_costs(file_id uuid DEFAULT NULL, search_text text DEFAULT '')
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_catalog SET statement_timeout = '15s' AS $$
WITH f AS MATERIALIZED (
  SELECT * FROM public.import_files i
  WHERE (file_id IS NULL OR i.id = file_id)
    AND (COALESCE(search_text,'') = '' OR strpos(lower(i.reference||' '||i.supplier_name||' '||COALESCE(i.po_document_no,'')||' '||i.origin_port||' '||COALESCE(i.paper_type,'')), lower(btrim(search_text))) > 0)
  ORDER BY i.updated_at DESC LIMIT 500
), d AS (
  SELECT f.id, dd.valid_from, dd.port_release_pct, dd.freight_amount_ils, dd.freight_basis_tons
  FROM f LEFT JOIN LATERAL (
    SELECT * FROM public.landed_cost_defaults x WHERE x.valid_from <= COALESCE(f.order_date, f.created_at::date)
    ORDER BY x.valid_from DESC LIMIT 1) dd ON true
), l AS (
  SELECT l.*, (l.kind = 'deposit' OR l.is_refundable_deposit) AS is_deposit,
    CASE WHEN l.currency = 'ILS' THEN l.amount
         WHEN l.fx_rate IS NOT NULL THEN l.amount * l.fx_rate
         WHEN l.currency = f.currency AND f.fx_rate IS NOT NULL THEN l.amount * f.fx_rate END AS amount_ils
  FROM public.import_cost_lines l JOIN f ON f.id = l.import_file_id
), k AS (
  SELECT import_file_id, stage, kind, count(*) AS n,
    CASE WHEN bool_or(amount_ils IS NULL) THEN NULL ELSE sum(amount_ils) END AS ils
  FROM l WHERE NOT is_deposit GROUP BY import_file_id, stage, kind
), kinds AS (
  SELECT f.id, kind FROM f CROSS JOIN unnest(ARRAY['goods','port_release','freight','customs','broker','insurance','other']) AS kind
), est_base AS (
  SELECT kinds.id, kinds.kind, k.n, k.ils FROM kinds LEFT JOIN k ON k.import_file_id = kinds.id AND k.kind = kinds.kind AND k.stage = 'estimated'
), est AS (
  SELECT e.id, e.kind,
    CASE WHEN e.n IS NOT NULL THEN e.ils
         WHEN e.kind = 'port_release' THEN g.ils * COALESCE(f.port_release_pct_override, d.port_release_pct) / 100
         WHEN e.kind = 'freight' THEN ceil(f.total_tons / d.freight_basis_tons) * d.freight_amount_ils
         WHEN e.kind = 'goods' THEN NULL
         ELSE 0 END AS ils,
    CASE WHEN e.n IS NOT NULL THEN 'lines'
         WHEN e.kind = 'port_release' AND f.port_release_pct_override IS NOT NULL THEN 'file_pct'
         WHEN e.kind IN ('port_release','freight') THEN 'default'
         WHEN e.kind = 'goods' THEN 'missing'
         ELSE 'none' END AS source
  FROM est_base e JOIN f ON f.id = e.id JOIN d ON d.id = e.id
  LEFT JOIN est_base g ON g.id = e.id AND g.kind = 'goods'
), fin_goods AS (
  SELECT e.id, COALESCE(k.ils, CASE WHEN k.n IS NULL THEN e.ils END) AS ils, k.n IS NOT NULL AS from_final
  FROM est e LEFT JOIN k ON k.import_file_id = e.id AND k.kind = 'goods' AND k.stage = 'final' WHERE e.kind = 'goods'
), fin AS (
  SELECT e.id, e.kind,
    CASE WHEN k.n IS NOT NULL THEN k.ils
         WHEN e.kind = 'goods' THEN e.ils
         WHEN e.kind = 'port_release' AND e.source IN ('default','file_pct') THEN fg.ils * COALESCE(f.port_release_pct_override, d.port_release_pct) / 100
         ELSE e.ils END AS ils,
    CASE WHEN k.n IS NOT NULL THEN 'lines'
         WHEN e.source IN ('default','file_pct','none','missing') THEN e.source
         ELSE 'estimate' END AS source
  FROM est e JOIN f ON f.id = e.id JOIN d ON d.id = e.id JOIN fin_goods fg ON fg.id = e.id
  LEFT JOIN k ON k.import_file_id = e.id AND k.kind = e.kind AND k.stage = 'final'
), stage_totals AS (
  SELECT id, 'estimated' AS stage, CASE WHEN bool_or(ils IS NULL) THEN NULL ELSE sum(ils) END AS total,
    jsonb_object_agg(kind, jsonb_build_object('ils', ils, 'source', source)) AS components FROM est GROUP BY id
  UNION ALL
  SELECT id, 'final', CASE WHEN bool_or(ils IS NULL) THEN NULL ELSE sum(ils) END,
    jsonb_object_agg(kind, jsonb_build_object('ils', ils, 'source', source)) FROM fin GROUP BY id
), deposits AS (
  SELECT import_file_id, CASE WHEN bool_or(amount_ils IS NULL) THEN NULL ELSE sum(amount_ils) END AS ils, count(*) AS n
  FROM l WHERE is_deposit GROUP BY import_file_id
), missing_fx AS (
  SELECT import_file_id, count(*) AS n FROM l WHERE amount_ils IS NULL GROUP BY import_file_id
), rows AS (
  SELECT f.id, f.reference, f.po_document_no, f.work_year, f.supplier_code, f.supplier_name, f.incoterm, f.origin_port,
    f.paper_type, f.currency, f.fx_rate, f.fx_date, f.total_tons, f.order_date, f.status,
    f.port_release_pct_override, f.notes, f.updated_at,
    jsonb_build_object('valid_from', d.valid_from, 'port_release_pct', d.port_release_pct,
      'freight_amount_ils', d.freight_amount_ils, 'freight_basis_tons', d.freight_basis_tons) AS defaults_applied,
    jsonb_build_object('total_ils', e.total, 'per_ton_ils', e.total / f.total_tons, 'components', e.components) AS estimated,
    jsonb_build_object('total_ils', fi.total, 'per_ton_ils', fi.total / f.total_tons, 'components', fi.components) AS final,
    COALESCE(dep.ils, 0) AS deposits_excluded_ils, COALESCE(dep.n, 0) AS deposit_lines,
    COALESCE(mf.n, 0) AS lines_missing_fx,
    (SELECT count(*) FROM l WHERE l.import_file_id = f.id) AS line_count
  FROM f JOIN d ON d.id = f.id
  JOIN stage_totals e ON e.id = f.id AND e.stage = 'estimated'
  JOIN stage_totals fi ON fi.id = f.id AND fi.stage = 'final'
  LEFT JOIN deposits dep ON dep.import_file_id = f.id
  LEFT JOIN missing_fx mf ON mf.import_file_id = f.id
)
SELECT jsonb_build_object(
  'files', COALESCE((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.updated_at DESC) FROM rows r), '[]'::jsonb),
  'lines', CASE WHEN file_id IS NULL THEN '[]'::jsonb ELSE COALESCE((SELECT jsonb_agg(to_jsonb(x) - 'import_file_id' ORDER BY x.position) FROM l x), '[]'::jsonb) END,
  'defaults', COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.valid_from DESC) FROM public.landed_cost_defaults x), '[]'::jsonb),
  'formula', 'goods + port_release(default % of goods unless overridden) + freight(ceil(tons/basis) x amount unless overridden) + customs + broker + insurance + other; refundable deposits excluded; each line converted to ILS at its own rate',
  'truncated', (SELECT count(*) >= 500 FROM f)
);
$$;

REVOKE ALL ON FUNCTION public.save_import_file(uuid, text, jsonb, jsonb, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.add_landed_cost_default(uuid, text, date, numeric, numeric, numeric, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_landed_costs(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_import_file(uuid, text, jsonb, jsonb, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.add_landed_cost_default(uuid, text, date, numeric, numeric, numeric, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_landed_costs(uuid, text) TO service_role;
COMMIT;
NOTIFY pgrst, 'reload schema';
