import type ExcelJS from "exceljs";
import type { XlsxCellValue, XlsxColumn, XlsxDetails, XlsxSheet, XlsxWorkbookSpec } from "@/lib/export/xlsx";
import {
  CURRENCY_WORDS,
  SUPPLIER_TYPE_LABELS,
  isKnownCurrency,
  itemsFromServer,
  quarterLong,
  quarterPivot,
  quartersInRange,
  single,
  suppliersFromServer,
  type ItemAgg,
  type MatchedLine,
  type ProcurementLine,
  type QuarterPivotRow,
  type ServerItemRow,
  type ServerQuarterRow,
  type ServerSupplierRow,
  type SupplierAgg,
} from "@/lib/procurement/ledger";
import { originRegionLabels } from "@/lib/procurement/supplier-roles";

/**
 * The procurement workbook (admin spec §3.7, §5.12): one spec builder for the page export (built in the browser
 * from exactly the rows on screen) and the server route (GET /api/admin/operations?view=procurement&export=xlsx).
 * Sheet order: פירוט שורות → סיכום לפי ספק → סיכום לפי פריט → סיכום רבעוני → פרטים. Row 1 is always the header;
 * real dates, typed money and unit prices, SUBTOTAL totals only where one currency / one unit, enums in Hebrew,
 * no internal or ISO timestamp columns. Client-safe: exceljs is loaded lazily by buildProcurementWorkbook only.
 */

const ROLE_LABELS: Record<string, string> = { ...SUPPLIER_TYPE_LABELS };
const ORIGIN_LABELS: Record<string, string> = { ...originRegionLabels };

/** Money columns: typed in the one currency all rows share; otherwise a plain decimal next to a currency column. */
function moneyColumn(key: string, label: string, currency: string | null, options: { unitPrice?: boolean; sum?: boolean } = {}): XlsxColumn {
  if (currency && isKnownCurrency(currency))
    return { key, label, type: options.unitPrice ? "unit_price" : "money", currency, sum: options.sum };
  return { key, label, type: "decimal", sum: false };
}

const currencyColumn: XlsxColumn = { key: "currency", label: "מטבע", type: "text", labels: CURRENCY_WORDS };

/** פירוט שורות: exactly the lines given (the page passes its filtered rows). */
export function procurementLinesSheet(lines: Array<ProcurementLine | MatchedLine>): XlsxSheet {
  const currency = single(lines, (line) => line.currency);
  const unit = single(lines, (line) => line.unit);
  const columns: XlsxColumn[] = [
    { key: "invoice_at", label: "תאריך חשבונית", type: "date" },
    { key: "invoice_no", label: "מספר חשבונית", type: "id" },
    { key: "supplier_code", label: "קוד ספק", type: "id" },
    { key: "supplier_name", label: "ספק", type: "text" },
    { key: "item_code", label: "קוד פריט", type: "id" },
    { key: "item_name", label: "תיאור פריט", type: "text" },
    // R7: one total only when every line has the same (known) unit.
    { key: "quantity", label: unit ? `כמות (${unit})` : "כמות", type: "decimal", sum: Boolean(unit) },
    { key: "unit", label: "יחידה", type: "text" },
    moneyColumn("unit_price", "מחיר ליחידה", currency, { unitPrice: true }),
    moneyColumn("line_amount", "סכום שורה", currency, { sum: true }),
    ...(currency && isKnownCurrency(currency) ? [] : [currencyColumn]),
    { key: "note", label: "הערה", type: "text" },
  ];
  const rows = lines.map((line) => {
    const notes = [
      line.unit ? null : "ללא יחידה",
      isKnownCurrency(line.currency) ? null : "מטבע לא ידוע",
      "supplierOnly" in line && line.supplierOnly ? "התאמה לפי ספק" : null,
    ].filter(Boolean);
    return {
      invoice_at: line.invoice_at,
      invoice_no: line.invoice_no,
      supplier_code: line.supplier_code,
      supplier_name: line.supplier_name,
      item_code: line.item_code,
      item_name: line.item_name,
      quantity: line.quantity,
      unit: line.unit,
      unit_price: line.unit_price,
      line_amount: line.line_amount,
      currency: line.currency,
      note: notes.join(" · ") || null,
    } satisfies Record<string, XlsxCellValue>;
  });
  return { name: "פירוט שורות", columns, rows };
}

/** סיכום לפי ספק: ILS amounts (other currencies in their own text column, never added). */
export function supplierSummarySheet(rows: SupplierAgg[]): XlsxSheet {
  const hasOther = rows.some((row) => row.other.length > 0);
  return {
    name: "סיכום לפי ספק",
    columns: [
      { key: "supplier_name", label: "ספק", type: "text" },
      { key: "supplier_code", label: "קוד ספק", type: "id" },
      { key: "role", label: "סוג", type: "text", labels: ROLE_LABELS },
      { key: "origin", label: "מקור", type: "text", labels: ORIGIN_LABELS },
      { key: "invoices", label: "חשבוניות", type: "integer", sum: true },
      { key: "lines", label: "שורות", type: "integer", sum: true },
      { key: "amount", label: "סכום", type: "money", currency: "ILS", sum: true },
      { key: "share", label: "% מהרכש", type: "percent" },
      { key: "lastInvoice", label: "חשבונית אחרונה", type: "date" },
      ...(hasOther ? [{ key: "other", label: "במטבע אחר", type: "text" } as XlsxColumn] : []),
    ],
    rows: rows.map((row) => ({
      supplier_name: row.supplier_name,
      supplier_code: row.supplier_code,
      role: row.role ?? "unassigned",
      origin: row.origin,
      invoices: row.invoices,
      lines: row.lines,
      amount: row.amount,
      share: row.share === null ? null : row.share / 100,
      lastInvoice: row.lastInvoice,
      other: row.other.map((total) => `${total.amount.toFixed(2)} ${CURRENCY_WORDS[total.currency] ?? total.currency}`).join(" · ") || null,
    })),
  };
}

/** סיכום לפי פריט: no quantity total (units differ between items). */
export function itemSummarySheet(rows: ItemAgg[]): XlsxSheet {
  const currency = single(rows, (row) => row.currency);
  return {
    name: "סיכום לפי פריט",
    columns: [
      { key: "item_code", label: "קוד פריט", type: "id" },
      { key: "item_name", label: "פריט", type: "text" },
      { key: "unit", label: "יחידה", type: "text" },
      { key: "lines", label: "שורות", type: "integer", sum: true },
      { key: "suppliers", label: "ספקים", type: "integer" },
      { key: "quantity", label: "כמות", type: "decimal" },
      moneyColumn("avgPrice", "מחיר ממוצע משוקלל", currency, { unitPrice: true }),
      moneyColumn("lastPrice", "מחיר אחרון", currency, { unitPrice: true }),
      { key: "lastDate", label: "תאריך המחיר האחרון", type: "date" },
      moneyColumn("amount", "סכום", currency, { sum: true }),
      ...(currency && isKnownCurrency(currency) ? [] : [currencyColumn]),
    ],
    rows: rows.map((row) => ({
      item_code: row.item_code, item_name: row.item_name, unit: row.unit, lines: row.lines, suppliers: row.suppliers,
      quantity: row.quantity, avgPrice: row.avgPrice, lastPrice: row.lastPrice, lastDate: row.lastDate, amount: row.amount, currency: row.currency,
    })),
  };
}

/** סיכום רבעוני: item × supplier, per quarter the amount and the weighted price, then the last price change. */
export function quarterSummarySheet(rows: QuarterPivotRow[], quarters: string[]): XlsxSheet {
  const currency = single(rows, (row) => row.currency);
  const perQuarter: XlsxColumn[] = quarters.flatMap((quarter) => [
    moneyColumn(`a:${quarter}`, `סכום · ${quarterLong(quarter)}`, currency, { sum: true }),
    moneyColumn(`p:${quarter}`, `מחיר ממוצע · ${quarterLong(quarter)}`, currency, { unitPrice: true }),
  ]);
  return {
    name: "סיכום רבעוני",
    columns: [
      { key: "item_code", label: "קוד פריט", type: "id" },
      { key: "item_name", label: "פריט", type: "text" },
      { key: "supplier_name", label: "ספק", type: "text" },
      { key: "unit", label: "יחידה", type: "text" },
      ...perQuarter,
      { key: "priceDelta", label: "שינוי מחיר (רבעון אחרון)", type: "percent" },
      { key: "quarterlyRate", label: "קצב רבעוני (כמות)", type: "decimal" },
      ...(currency && isKnownCurrency(currency) ? [] : [currencyColumn]),
    ],
    rows: rows.map((row) => {
      const out: Record<string, XlsxCellValue> = {
        item_code: row.item_code, item_name: row.item_name, supplier_name: row.supplier_name, unit: row.unit,
        priceDelta: row.priceDelta === null ? null : row.priceDelta / 100, quarterlyRate: row.quarterlyRate, currency: row.currency,
      };
      for (const quarter of quarters) {
        out[`a:${quarter}`] = row.cells[quarter]?.amount ?? null;
        out[`p:${quarter}`] = row.cells[quarter]?.price ?? null;
      }
      return out;
    }),
  };
}

export type ProcurementWorkbookInput = {
  lines: Array<ProcurementLine | MatchedLine>;
  suppliers?: SupplierAgg[];
  items?: ItemAgg[];
  pivot?: { rows: QuarterPivotRow[]; quarters: string[] };
  details: XlsxDetails;
};

export function procurementWorkbookSpec(input: ProcurementWorkbookInput): XlsxWorkbookSpec {
  const sheets: XlsxSheet[] = [procurementLinesSheet(input.lines)];
  if (input.suppliers?.length) sheets.push(supplierSummarySheet(input.suppliers));
  if (input.items?.length) sheets.push(itemSummarySheet(input.items));
  if (input.pivot?.rows.length) sheets.push(quarterSummarySheet(input.pivot.rows, input.pivot.quarters));
  return { sheets, details: { ...input.details, rowCount: input.details.rowCount ?? input.lines.length } };
}

/* ---------- Server export (the route's existing contract) ---------- */

export type ProcurementExportData = {
  from: string;
  to: string;
  sourceRows: number;
  latestSync?: string | null;
  coverage: { excludedNonFinancialLines?: number };
  quarters: ServerQuarterRow[];
  suppliers: ServerSupplierRow[];
  items?: ServerItemRow[];
  quartersTruncated?: boolean;
  suppliersTruncated?: boolean;
  itemsTruncated?: boolean;
  appliedFilters?: { search?: string; keyboardLayoutSearch?: string };
  invoiceLines: { lines: ProcurementLine[]; total_count: number; truncated: boolean } | null;
};

const dayLabel = (iso: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return match ? `${Number(match[3])}.${Number(match[2])}.${match[1]}` : iso;
};

/** Every caveat the server workbook must carry (truncation, currencies, excluded annotation lines). */
export function procurementCaveats(data: Pick<ProcurementExportData, "invoiceLines" | "coverage" | "quartersTruncated" | "suppliersTruncated" | "itemsTruncated">, shownLines: number) {
  const caveats = ["מטבעות ויחידות אינם מאוחדים: סכום כולל רק כשכל השורות באותו מטבע או באותה יחידה."];
  const total = data.invoiceLines?.total_count ?? 0;
  if (data.invoiceLines?.truncated)
    caveats.push(`תוצאה חלקית: הקובץ כולל ${shownLines.toLocaleString("he-IL")} שורות אחרונות מתוך ${total.toLocaleString("he-IL")}. צמצמו את הטווח או החיפוש לקובץ מלא.`);
  if (data.quartersTruncated || data.suppliersTruncated || data.itemsTruncated)
    caveats.push("חלק מהסיכומים מוגבלים ל-500–1,000 קבוצות. צמצמו את החיפוש לסיכום מלא.");
  if (data.coverage.excludedNonFinancialLines)
    caveats.push(`${data.coverage.excludedNonFinancialLines.toLocaleString("he-IL")} שורות הערה בחשבונית (ללא קוד פריט, כמות או סכום) אינן נכללות.`);
  return caveats;
}

/** The route's workbook: same sheets and contract as the page export, from the whole server result. */
export async function buildProcurementWorkbook(data: ProcurementExportData): Promise<ExcelJS.Workbook> {
  const lines = data.invoiceLines?.lines ?? [];
  const quarters = quartersInRange(data.from, data.to);
  const search = data.appliedFilters?.keyboardLayoutSearch || data.appliedFilters?.search || "";
  const spec = procurementWorkbookSpec({
    lines,
    suppliers: suppliersFromServer(data.suppliers ?? [], lines),
    items: itemsFromServer(data.items ?? [], data.quarters ?? [], lines),
    pivot: { rows: quarterPivot(data.quarters ?? [], quarters, data), quarters },
    details: {
      title: "רכש · שורות חשבוניות ספק",
      range: `${dayLabel(data.from)}–${dayLabel(data.to)}`,
      filters: search ? { "חיפוש": search } : {},
      source: "BINA · חשבוניות ספק",
      freshness: data.latestSync ? new Date(data.latestSync).toLocaleString("he-IL", { timeZone: "Asia/Jerusalem" }) : null,
      rowCount: lines.length,
      caveats: procurementCaveats(data, lines.length),
    },
  });
  const { buildWorkbook } = await import("@/lib/export/xlsx");
  return buildWorkbook(spec);
}
