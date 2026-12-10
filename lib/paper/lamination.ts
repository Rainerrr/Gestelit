/**
 * Lamination on the paper board (admin spec §5.13, Yuval's ask): lamination is not in the paper catalog, so its
 * matte / gloss families come from the supplier-invoice lines (family and finish derived from the item name, never
 * the supplier name). It is measured in its invoice unit (metres), never tons: the screen shows it in its own table
 * with unit-safe headers, and the workbook in its own sheet, both outside the ton totals.
 * Client-safe (no exceljs import).
 */
import type { XlsxCellValue, XlsxColumn, XlsxSheet } from "@/lib/export/xlsx";
import { deriveFamily, deriveFinish } from "@/lib/ai/tables/item-derivations";
import { israelDay, type ProcurementLine } from "@/lib/procurement/ledger";
import type { PaperRow } from "@/lib/paper/summary";
import { PAPER_ORIGIN_LABELS, type PaperOrigin } from "@/lib/paper/board";

export const LAMINATION = "למינציה";
export const isLaminationFamily = (family: string | null | undefined) => Boolean(family && family.startsWith(LAMINATION));

export type LaminationCell = { quantity: number | null; amount: number; price: number | null; lines: number; missingUnitLines: number };
export type LaminationRow = {
  key: string;
  family: string;
  origin: PaperOrigin;
  /** The invoice unit (part of the row key, so one unit per row). */
  unit: string | null;
  cells: Record<number, LaminationCell>;
  suppliers: Array<{ name: string; amount: number }>;
  ilsAmount: number;
};

/** Lamination lines in shekels (₪ per metre is only comparable within one currency). */
export function laminationLines(lines: ProcurementLine[] | null | undefined): ProcurementLine[] {
  return (lines ?? []).filter((line) => deriveFamily(line.item_name) === LAMINATION && line.currency === "ILS");
}

const yearOfLine = (line: ProcurementLine) => Number(israelDay(line.invoice_at)?.slice(0, 4));
const familyOfLine = (line: ProcurementLine) => `${LAMINATION} ${deriveFinish(line.item_name) ?? "ללא גימור מזוהה"}`;

/** finish × origin × unit rows with per-year quantity, amount and the weighted ₪ per unit. */
export function laminationBoard(lines: ProcurementLine[], years: number[], originOf: (code: number | null) => PaperOrigin): LaminationRow[] {
  type Acc = { row: LaminationRow; priced: Record<number, { amount: number; qty: number }>; suppliers: Map<string, number> };
  const map = new Map<string, Acc>();
  for (const line of lines) {
    const year = yearOfLine(line);
    if (!years.includes(year)) continue;
    const family = familyOfLine(line);
    const origin = originOf(line.supplier_code);
    const key = `lam|${family}|${origin}|${line.unit ?? ""}`;
    const acc = map.get(key) ?? { row: { key, family, origin, unit: line.unit, cells: {}, suppliers: [], ilsAmount: 0 }, priced: {}, suppliers: new Map<string, number>() };
    const cell = acc.row.cells[year] ?? { quantity: null, amount: 0, price: null, lines: 0, missingUnitLines: 0 };
    if (typeof line.quantity === "number" && line.unit) cell.quantity = (cell.quantity ?? 0) + line.quantity;
    cell.amount += line.line_amount ?? 0;
    cell.lines += 1;
    if (!line.unit) cell.missingUnitLines += 1;
    acc.row.ilsAmount += line.line_amount ?? 0;
    if (line.unit && Number(line.quantity) > 0 && Number(line.unit_price) > 0) {
      const priced = acc.priced[year] ?? { amount: 0, qty: 0 };
      priced.amount += Number(line.unit_price) * Number(line.quantity);
      priced.qty += Number(line.quantity);
      acc.priced[year] = priced;
    }
    acc.row.cells[year] = cell;
    if (line.supplier_name) acc.suppliers.set(line.supplier_name, (acc.suppliers.get(line.supplier_name) ?? 0) + (line.line_amount ?? 0));
    map.set(key, acc);
  }
  return [...map.values()].map(({ row, priced, suppliers }) => {
    for (const year of Object.keys(row.cells).map(Number)) row.cells[year].price = priced[year]?.qty ? priced[year].amount / priced[year].qty : null;
    return { ...row, suppliers: [...suppliers.entries()].sort((a, b) => b[1] - a[1]).map(([name, amount]) => ({ name, amount })) };
  }).sort((a, b) => a.family.localeCompare(b.family, "he") || b.ilsAmount - a.ilsAmount);
}

/** The lamination families present (for the family filter). */
export function laminationFamilies(lines: ProcurementLine[]): string[] {
  return Array.from(new Set(lines.map(familyOfLine))).sort((a, b) => a.localeCompare(b, "he"));
}

/** One unit for every row, or null when they differ (then each cell carries its unit). */
export function laminationUnit(rows: LaminationRow[]): string | null {
  const units = new Set(rows.map((row) => row.unit ?? ""));
  return units.size === 1 ? rows[0]?.unit ?? null : null;
}

/** "₪ למטר" (Hebrew prefix ל joins the unit word). */
export const perUnitLabel = (unit: string | null) => `₪ ל${unit ?? "יחידה"}`;

/** The "למינציה" sheet: one row per screen row × year, in metres and ₪ per metre (never in a ton column). */
export function laminationSheet(rows: LaminationRow[], years: number[]): XlsxSheet {
  const unit = laminationUnit(rows);
  const out: Array<Record<string, XlsxCellValue>> = [];
  for (const row of rows)
    for (const year of years) {
      const cell = row.cells[year];
      if (!cell) continue;
      out.push({
        family: row.family, origin: row.origin, year, unit: row.unit, quantity: cell.quantity, price: cell.price,
        amount: cell.amount || null, lines: cell.lines, suppliers: row.suppliers.map((supplier) => supplier.name).join(", ") || null,
        note: cell.missingUnitLines ? `${cell.missingUnitLines} שורות ללא יחידה` : cell.price == null ? "אין מחיר חיובי" : null,
      });
    }
  const columns: XlsxColumn[] = [
    { key: "family", label: "משפחה", type: "text" },
    { key: "origin", label: "מקור", type: "text", labels: PAPER_ORIGIN_LABELS as Record<string, string> },
    { key: "year", label: "שנה", type: "id" },
    { key: "unit", label: "יחידה", type: "text" },
    // A quantity total only when every row is in the same unit (R7).
    { key: "quantity", label: unit ? `כמות (${unit})` : "כמות", type: "decimal", sum: Boolean(unit) },
    { key: "price", label: perUnitLabel(unit), type: "unit_price", currency: "ILS" },
    { key: "amount", label: "סכום (ש״ח)", type: "money", currency: "ILS", sum: true },
    { key: "lines", label: "שורות", type: "integer", sum: true },
    { key: "suppliers", label: "ספקים", type: "text" },
    { key: "note", label: "הערה", type: "text" },
  ];
  return { name: "למינציה", columns, rows: out };
}

/** Lamination per family × year × supplier × unit, shaped like the paper RPC rows (tons always null). */
export function laminationSupplierRows(lines: ProcurementLine[], years: number[]): PaperRow[] {
  type Acc = PaperRow & { invoices: Set<string>; items: Set<string>; pricedAmount: number; pricedQty: number };
  const map = new Map<string, Acc>();
  for (const line of lines) {
    const year = yearOfLine(line);
    if (!years.includes(year)) continue;
    const family = familyOfLine(line);
    const key = `${family}|${year}|${line.supplier_code ?? line.supplier_name ?? ""}|${line.unit ?? ""}`;
    const acc = map.get(key) ?? {
      paper_type: family, year, supplier_code: line.supplier_code, supplier_name: line.supplier_name, unit: line.unit, currency: "ILS",
      line_count: 0, invoice_count: 0, item_count: 0, amount: 0, quantity: null, weighted_unit_price: null, tons: null,
      unit_missing: !line.unit, unconfirmed_lines: 0, latest_sync: null, invoices: new Set<string>(), items: new Set<string>(), pricedAmount: 0, pricedQty: 0,
    };
    acc.line_count += 1;
    acc.amount = (acc.amount ?? 0) + (line.line_amount ?? 0);
    if (typeof line.quantity === "number" && line.unit) acc.quantity = (acc.quantity ?? 0) + line.quantity;
    if (line.unit && Number(line.quantity) > 0 && Number(line.unit_price) > 0) {
      acc.pricedAmount += Number(line.unit_price) * Number(line.quantity);
      acc.pricedQty += Number(line.quantity);
    }
    acc.invoices.add(String(line.invoice_no ?? ""));
    acc.items.add(String(line.item_code ?? line.item_name ?? ""));
    map.set(key, acc);
  }
  return [...map.values()].map(({ invoices, items, pricedAmount, pricedQty, ...row }) => ({
    ...row, invoice_count: invoices.size, item_count: items.size, weighted_unit_price: pricedQty ? pricedAmount / pricedQty : null,
  }));
}
