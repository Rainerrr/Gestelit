import { createServiceSupabase } from "@/lib/supabase/client";
import { validateSupplierRole, type SupplierRoleRow } from "@/lib/procurement/supplier-roles";

/** Manual supplier roles (plan 3.2 D). Service role only; admin routes and the AI read them. */
export async function fetchSupplierRoles(): Promise<SupplierRoleRow[]> {
  const { data, error } = await createServiceSupabase()
    .from("supplier_roles")
    .select("supplier_code,role,origin_region,notes,updated_by,updated_at")
    .order("supplier_code")
    .limit(2000);
  if (error) throw Error("SUPPLIER_ROLES_UNAVAILABLE");
  return (data ?? []) as SupplierRoleRow[];
}

export async function saveSupplierRole(body: Record<string, unknown>, updatedBy: string) {
  const row = validateSupplierRole(body);
  const db = createServiceSupabase();
  const known = await db.from("operations_supplier_directory").select("supplier_code").eq("supplier_code", row.supplier_code).maybeSingle();
  if (known.error || !known.data) throw Error("UNKNOWN_SUPPLIER");
  const { data, error } = await db
    .from("supplier_roles")
    .upsert({ ...row, updated_by: updatedBy.slice(0, 200) }, { onConflict: "supplier_code" })
    .select("supplier_code,role,origin_region,notes,updated_by,updated_at")
    .single();
  if (error || !data) throw Error("SUPPLIER_ROLE_SAVE_FAILED");
  return data as SupplierRoleRow;
}

export async function deleteSupplierRole(supplierCode: number) {
  if (!Number.isInteger(supplierCode) || supplierCode <= 0) throw Error("INVALID_SUPPLIER_ROLE");
  const { error } = await createServiceSupabase().from("supplier_roles").delete().eq("supplier_code", supplierCode);
  if (error) throw Error("SUPPLIER_ROLE_DELETE_FAILED");
}
