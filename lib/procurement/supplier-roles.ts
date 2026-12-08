/** Manual supplier classification (plan 3.2 D). Pure module: safe for client and server. */
export const SUPPLIER_ROLES = ["raw_material", "subcontractor", "import_forwarder", "other"] as const;
export type SupplierRole = (typeof SUPPLIER_ROLES)[number];
export const supplierRoleLabels: Record<SupplierRole, string> = {
  raw_material: "ספק חומר גלם",
  subcontractor: "קבלן משנה (עבודות חוץ)",
  import_forwarder: "שילוח ויבוא",
  other: "אחר",
};
export const ORIGIN_REGIONS = ["local", "import", "unknown"] as const;
export type OriginRegion = (typeof ORIGIN_REGIONS)[number];
export const originRegionLabels: Record<OriginRegion, string> = {
  local: "מקומי",
  import: "יבוא",
  unknown: "לא ידוע",
};
export type SupplierRoleRow = {
  supplier_code: number;
  role: SupplierRole;
  origin_region: OriginRegion;
  notes: string;
  updated_by?: string;
  updated_at?: string;
};

export function validateSupplierRole(body: Record<string, unknown>) {
  const supplier_code = Number(body.supplier_code);
  const role = String(body.role ?? "");
  const origin_region = String(body.origin_region ?? "unknown");
  const notes = String(body.notes ?? "").trim();
  if (
    !Number.isInteger(supplier_code) || supplier_code <= 0 ||
    !(SUPPLIER_ROLES as readonly string[]).includes(role) ||
    !(ORIGIN_REGIONS as readonly string[]).includes(origin_region) ||
    notes.length > 2000
  )
    throw Error("INVALID_SUPPLIER_ROLE");
  return { supplier_code, role: role as SupplierRole, origin_region: origin_region as OriginRegion, notes };
}

/** Role filter accepted by the procurement analysis; "unassigned" = no role recorded. */
export function parseSupplierRoleFilter(value: unknown): SupplierRole | "unassigned" | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const text = String(value);
  if (text === "unassigned" || (SUPPLIER_ROLES as readonly string[]).includes(text)) return text as SupplierRole | "unassigned";
  throw Error("INVALID_SUPPLIER_ROLE_FILTER");
}
