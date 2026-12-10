-- Supplier roles (plan 3.2 D): raw-material suppliers vs lamination/finishing
-- subcontractors vs import forwarders. Maintained by hand in the admin
-- capabilities tab; read by the procurement analysis and the AI so that
-- "ספקי גלילים" and "עבודות למינציה" can be told apart. BINA is not changed.
BEGIN; SET LOCAL lock_timeout='3s';
CREATE TABLE IF NOT EXISTS public.supplier_roles (
 supplier_code integer PRIMARY KEY CHECK (supplier_code > 0),
 role text NOT NULL CHECK (role IN ('raw_material','subcontractor','import_forwarder','other')),
 origin_region text NOT NULL DEFAULT 'unknown' CHECK (origin_region IN ('local','import','unknown')),
 notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
 updated_by text NOT NULL DEFAULT '' CHECK (length(updated_by) <= 200),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.supplier_roles IS 'Manual supplier classification (raw_material, subcontractor, import_forwarder, other). Not a BINA field.';
ALTER TABLE public.supplier_roles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.supplier_roles FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.supplier_roles TO service_role;
DROP TRIGGER IF EXISTS supplier_roles_updated ON public.supplier_roles;
CREATE TRIGGER supplier_roles_updated BEFORE UPDATE ON public.supplier_roles
 FOR EACH ROW EXECUTE FUNCTION public.sales_foundation_set_updated_at();
COMMIT;
NOTIFY pgrst,'reload schema';
