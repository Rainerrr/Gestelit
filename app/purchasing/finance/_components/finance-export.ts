import type { XlsxCellValue, XlsxColumn, XlsxDetails, XlsxSheet } from "@/lib/export/xlsx";
import type { DataColumn } from "@/components/kit/data/data-table";
import { AGING_KEYS, AGING_LABEL, STATUS_LABEL, agingOf, daysLate, inMoney, isValidDates, openAmount, toNumber, type CustomerAging, type FinanceDoc, type FinanceFilters } from "./finance-model";

/**
 * Workbook for חשבוניות פתוחות (spec §3.7): פירוט (the filtered documents) → סיכום לפי לקוח (the aging table)
 * → פרטים (built by the xlsx contract from `details`). Header in row 1, real dates, SUBTOTAL totals, ids as text.
 */

export const ESTIMATE_CAVEAT = "חוב הלקוחות הוא הערכה: הוא מחושב לפי סימון 'שולם' בבינה, והקבלות נרשמות בחשבשבת ועדיין אינן מסונכרנות. הסכומים עלולים להיות גבוהים מהמציאות.";

const DOC_COLUMNS: XlsxColumn[] = [
  { key: "customer", label: "לקוח", type: "text" },
  { key: "customer_code", label: "קוד לקוח", type: "id" },
  { key: "document_no", label: "מספר חשבונית", type: "id" },
  { key: "document_at", label: "תאריך חשבונית", type: "date" },
  { key: "due_at", label: "תאריך פירעון", type: "date" },
  { key: "days_late", label: "ימי איחור", type: "integer" },
  { key: "aging", label: "גיל חוב (הערכה)", type: "text" },
  { key: "total", label: "סכום החשבונית", type: "money" },
  { key: "open", label: "יתרה פתוחה (הערכה)", type: "money", sum: true },
  { key: "pka", label: "פק״ע", type: "id" },
  { key: "delivery", label: "תעודת משלוח", type: "id" },
  { key: "salesperson", label: "איש מכירות", type: "text" },
  { key: "note", label: "הערה", type: "text" },
];

const noteFor = (doc: FinanceDoc) => {
  if (doc.date_quality === "suspicious") return "תאריך חשוד: לא נכלל בגיל החוב ובסכומים";
  if (doc.date_quality === "missing") return "חסר תאריך: לא נכלל בגיל החוב ובסכומים";
  if (!doc.due_at) return "אין תאריך פירעון";
  if ((doc.currency_group || "ILS") !== "ILS") return `מטבע ${doc.currency_group}: לא נכלל בסכומים בש״ח`;
  return null;
};

const docRecord = (doc: FinanceDoc, now: number): Record<string, XlsxCellValue> => {
  const bucket = agingOf(doc, now);
  const paid = doc.paid_status === "paid" || (toNumber(doc.open_amount) ?? 0) <= 0;
  return {
    customer: doc.party_name ?? null,
    customer_code: doc.party_code ?? null,
    document_no: doc.document_no ?? null,
    document_at: isValidDates(doc) ? doc.document_at : null,
    due_at: isValidDates(doc) ? doc.due_at : null,
    days_late: daysLate(doc, now),
    aging: bucket ? AGING_LABEL[bucket] : null,
    total: toNumber(doc.total_amount),
    // Only money the screen counts (dated, in ₪) gets a value, so the SUBTOTAL equals the on-screen total; the reason
    // for a blank stays in "הערה". Paid documents keep their 0.
    open: inMoney(doc) || openAmount(doc) === 0 ? openAmount(doc) : null,
    pka: doc.related_work_order_id ?? null,
    delivery: doc.related_delivery_no ?? null,
    salesperson: doc.salesperson ?? null,
    note: noteFor(doc),
    status: paid ? "שולם" : "פתוחה (הערכה)",
  };
};

export function documentsSheet(docs: FinanceDoc[], now: number = Date.now()): XlsxSheet {
  return { name: "פירוט", columns: DOC_COLUMNS, rows: docs.map((doc) => docRecord(doc, now)) };
}

/**
 * The same "פירוט" columns as kit DataColumns (for ExportButton's fetchAll path), plus a status column: the
 * drawer's "כל החשבוניות של הלקוח" file holds paid documents too.
 */
export const customerDocExportColumns: DataColumn<FinanceDoc>[] = [
  ...DOC_COLUMNS,
  { key: "status", label: "סטטוס (לפי סימון 'שולם' בבינה)", type: "text" } satisfies XlsxColumn,
].map((column) => ({
  key: column.key,
  header: column.label,
  cell: () => null,
  exportLabel: column.label,
  exportType: column.type,
  // Only open money is summed; the document total sums paid and open together, so it gets no total.
  sum: column.key === "open",
  exportValue: (doc: FinanceDoc) => docRecord(doc, Date.now())[column.key] ?? null,
}));

export function customerSheet(rows: CustomerAging[]): XlsxSheet {
  return {
    name: "סיכום לפי לקוח",
    columns: [
      { key: "customer", label: "לקוח", type: "text" },
      { key: "customer_code", label: "קוד לקוח", type: "id" },
      ...AGING_KEYS.map((key): XlsxColumn => ({ key, label: AGING_LABEL[key], type: "money", sum: true })),
      { key: "total", label: "סה״כ פתוח", type: "money", sum: true },
      { key: "max_days", label: "מקס׳ ימי איחור", type: "integer" },
      { key: "last_doc", label: "חשבונית אחרונה", type: "date" },
      { key: "docs", label: "חשבוניות פתוחות", type: "integer", sum: true },
    ],
    rows: rows.map((row) => ({
      customer: row.name,
      customer_code: row.code,
      ...Object.fromEntries(AGING_KEYS.map((key) => [key, row.buckets[key]])),
      total: row.total,
      max_days: row.maxDaysLate,
      last_doc: row.lastDocAt,
      docs: row.docCount,
    })),
  };
}

/**
 * The words the active filters add to the workbook name (§3.7), so a filtered export never shares the unfiltered
 * file's name: "באיחור", "גיל חוב 31–60", then the customer or the search ("חשבוניות פתוחות באיחור 10.12.2026").
 */
export function exportFilterWords(filters: Pick<FinanceFilters, "status" | "aging" | "q">, customerName: string | null = null) {
  return [
    filters.status ? STATUS_LABEL[filters.status] : null,
    filters.aging ? `גיל חוב ${AGING_LABEL[filters.aging]}` : null,
    customerName ?? (filters.q || null),
  ].filter(Boolean).join(" ") || null;
}

export function financeDetails(options: {
  title?: string;
  filters: Array<[string, string]>;
  generatedBy?: string | null;
  freshness?: string | null;
  caveats?: string[];
}): Omit<XlsxDetails, "rowCount"> {
  return {
    title: options.title ?? "חשבוניות פתוחות",
    filters: options.filters,
    generatedAt: new Date(),
    generatedBy: options.generatedBy ?? null,
    source: "BINA · חשבוניות לקוחות",
    freshness: options.freshness ?? null,
    caveats: [ESTIMATE_CAVEAT, ...(options.caveats ?? [])],
  };
}
