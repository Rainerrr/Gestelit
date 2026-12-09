import ExcelJS from "exceljs";
import type { ProcurementInvoiceLines } from "@/lib/data/operations";
import { hebrewQuarterLabel, israelInvoiceDate } from "@/lib/procurement/quarter";

type Row = Record<string, unknown>;
export type ProcurementExportData = {
  from: string;
  to: string;
  sourceRows: number;
  coverage: { excludedNonFinancialLines?: number };
  quarters: Row[];
  suppliers: Row[];
  forecast: Row[];
  quartersTruncated?: boolean;
  suppliersTruncated?: boolean;
  forecastTruncated?: boolean;
  appliedFilters?: { search?: string; keyboardLayoutSearch?: string };
  invoiceLines: ProcurementInvoiceLines | null;
};

const labels: Record<string, string> = {
  quarter: "רבעון", item_code: "קוד פריט", item_name: "תיאור פריט", unit: "יחידה", currency: "מטבע",
  supplier_code: "קוד ספק", supplier_name: "ספק", supplier_role: "סוג ספק", origin_region: "מקור", line_count: "מספר שורות",
  quantity: "כמות נטו", line_amount: "סכום שורות", min_unit_price: "מחיר מינימלי", max_unit_price: "מחיר מקסימלי",
  weighted_unit_price: "מחיר משוקלל", oldest_sync: "חותמת העדכון המוקדמת ברשומות", invoice_count: "מספר חשבוניות",
  purchased_quantity: "כמות רכישות חיובית", quarterly_baseline: "בסיס תכנון רבעוני", return_lines: "שורות החזרה",
  supplier_count: "מספר ספקים",
};

export const PROCUREMENT_LINE_COLUMNS: [keyof ProcurementInvoiceLines["lines"][number], string][] = [
  ["invoice_at", "תאריך חשבונית"],
  ["invoice_no", "מספר חשבונית"],
  ["supplier_code", "קוד ספק"],
  ["supplier_name", "ספק"],
  ["item_code", "קוד פריט"],
  ["item_name", "תיאור פריט"],
  ["quantity", "כמות"],
  ["unit", "יחידה"],
  ["unit_price", "מחיר ליחידה"],
  ["line_amount", "סכום שורה"],
  ["currency", "מטבע"],
];

const cell = (key: string, value: unknown) => {
  if (value === "UNKNOWN") return "לא ידוע";
  if (key === "quarter") return hebrewQuarterLabel(value);
  if (key === "invoice_at") return israelInvoiceDate(value);
  return value ?? "";
};

function addLinesSheet(book: ExcelJS.Workbook, data: ProcurementExportData) {
  const result = data.invoiceLines;
  if (!result) return;
  const sheet = book.addWorksheet("פירוט שורות", { views: [{ rightToLeft: true }] });
  const search = data.appliedFilters?.keyboardLayoutSearch ?? data.appliedFilters?.search ?? "";
  sheet.addRow([data.from, data.to, search ? `חיפוש: ${search}` : "ללא חיפוש", "מקור: שורות חשבוניות ספק, מהחדשה לישנה; ללא איחוד מטבעות או יחידות."]);
  sheet.addRow([
    "שורות תואמות", result.total_count, "שורות בקובץ", result.lines.length,
    result.truncated ? "תוצאה חלקית — יש לצמצם את טווח התאריכים או החיפוש" : "כל השורות התואמות",
  ]);
  sheet.addRow(PROCUREMENT_LINE_COLUMNS.map(([, label]) => label));
  for (const line of result.lines) sheet.addRow(PROCUREMENT_LINE_COLUMNS.map(([key]) => cell(key, line[key])));
  sheet.getRow(3).font = { bold: true };
  sheet.views = [{ rightToLeft: true, state: "frozen", ySplit: 3 }];
  sheet.columns.forEach((c) => (c.width = 18));
}

/** The procurement screen's Excel file: line detail (B3) plus the quarterly, supplier and baseline sheets. */
export async function buildProcurementWorkbook(data: ProcurementExportData) {
  const book = new ExcelJS.Workbook();
  const searching = Boolean(data.appliedFilters?.search);
  // With a search the detail comes first, as on the screen.
  if (searching) addLinesSheet(book, data);
  for (const [name, key] of [
    ["רכש רבעוני", "quarters"],
    ["ספקים", "suppliers"],
    ["בסיס תכנון", "forecast"],
  ] as const) {
    const sheet = book.addWorksheet(name, { views: [{ rightToLeft: true }] });
    sheet.addRow([
      data.from,
      data.to,
      "מקור: שורות חשבוניות ספק; ללא איחוד מטבעות או יחידות. תחזית בסיס אינה המלצת הזמנה.",
    ]);
    const rows = data[key];
    const keys = Object.keys(rows[0] ?? {});
    sheet.addRow(["שורות רכש תואמות", data.sourceRows, "שורות הערה ללא ערך שהוחרגו", data.coverage.excludedNonFinancialLines ?? 0, "קבוצות בקובץ", rows.length, data[`${key}Truncated`] ? "תוצאה חלקית — יש לצמצם את טווח התאריכים או החיפוש" : "כל הקבוצות התואמות לחיפוש"]);
    sheet.addRow(keys.map((k) => labels[k] ?? k));
    for (const row of rows) sheet.addRow(keys.map((k) => cell(k, row[k])));
    sheet.getRow(3).font = { bold: true };
    sheet.views = [{ rightToLeft: true, state: "frozen", ySplit: 3 }];
    sheet.columns.forEach((c) => (c.width = 24));
  }
  if (!searching) addLinesSheet(book, data);
  return book;
}
