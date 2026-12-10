/**
 * Materials and files for the release preview (plan 2.1 / P1c).
 *
 * Materials come from data already synced and linked to the PKA by its number:
 *  - sheet/material rows of the PKA (BINA DFHazmGlyonot production rows), and
 *  - purchase requests for the same PKA that are still open.
 * They are joined by item code. Quantities are in BINA's own unit, which is not always the
 * finished-product unit, so the preview shows them as BINA states them.
 *
 * Files are NOT listed: BINA's document index (Mismahim) is synced, but which of its keys
 * points at a PKA is unconfirmed (client question Q9). Until then the preview says so rather
 * than guessing a link.
 */
export const MATERIAL_SOURCE_TABLE = "DFHazmGlyonot";

type ProductionRowLike = {
  source_table?: string | null;
  item_code?: string | null;
  item_name?: string | null;
  planned_quantity?: number | string | null;
};

type PurchaseRowLike = {
  flow_type?: string | null;
  item_code?: string | null;
  item_name?: string | null;
  remaining_quantity?: number | string | null;
  supplier_name?: string | null;
};

export type ReleaseMaterial = {
  key: string;
  itemCode: string | null;
  name: string;
  /** Quantity on the PKA's material rows; null when the PKA has no such row. */
  requiredQuantity: number | null;
  /** Still open on purchase requests for this PKA. */
  openPurchaseQuantity: number;
  suppliers: string[];
};

export type ReleaseFilesState = {
  status: "unavailable";
  reason: string;
};

export const RELEASE_FILES_STATE: ReleaseFilesState = {
  status: "unavailable",
  reason: "רשימת הקבצים תוצג לאחר אישור השיוך בין מסמכי BINA לפק״ע. עד אז יש לבדוק את הקבצים ב-BINA.",
};

const num = (value: unknown) => {
  const parsed = typeof value === "number" ? value : Number(value ?? NaN);
  return Number.isFinite(parsed) ? parsed : null;
};

const clean = (value: string | null | undefined) => {
  const text = (value ?? "").trim();
  return text.length > 0 ? text : null;
};

export function buildReleaseMaterials(
  productionRows: ProductionRowLike[],
  purchasingRows: PurchaseRowLike[],
): ReleaseMaterial[] {
  const byKey = new Map<string, ReleaseMaterial>();
  const keyOf = (code: string | null, name: string | null) => (code ? `code:${code}` : name ? `name:${name}` : null);

  for (const row of productionRows) {
    if (row.source_table !== MATERIAL_SOURCE_TABLE) continue;
    const code = clean(row.item_code);
    const name = clean(row.item_name);
    const key = keyOf(code, name);
    if (!key) continue;
    const quantity = num(row.planned_quantity);
    const existing = byKey.get(key);
    if (existing) {
      if (quantity !== null) existing.requiredQuantity = (existing.requiredQuantity ?? 0) + quantity;
      continue;
    }
    byKey.set(key, { key, itemCode: code, name: name ?? code ?? "", requiredQuantity: quantity, openPurchaseQuantity: 0, suppliers: [] });
  }

  for (const row of purchasingRows) {
    if (row.flow_type !== "purchase_request") continue;
    const open = num(row.remaining_quantity) ?? 0;
    if (open <= 0) continue;
    const code = clean(row.item_code);
    const name = clean(row.item_name);
    const key = keyOf(code, name);
    if (!key) continue;
    const entry = byKey.get(key) ?? { key, itemCode: code, name: name ?? code ?? "", requiredQuantity: null, openPurchaseQuantity: 0, suppliers: [] };
    entry.openPurchaseQuantity += open;
    const supplier = clean(row.supplier_name);
    if (supplier && !entry.suppliers.includes(supplier)) entry.suppliers.push(supplier);
    byKey.set(key, entry);
  }

  return Array.from(byKey.values()).sort((a, b) => a.name.localeCompare(b.name, "he"));
}
