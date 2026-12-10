import ExcelJS from "exceljs";

/**
 * Shared Excel builder (admin UX spec §3.7): one builder for every page export and every AI table.
 * Every sheet is right-to-left with a bold frozen Hebrew header in row 1, an autofilter, widths measured from
 * the content, typed number formats, real Excel dates and an optional `סה״כ` row with =SUBTOTAL(109, …) on
 * `sum: true` columns (so totals follow Excel filters). Workbook `details` become a "פרטים" sheet at the end.
 * Values come from the caller (the DB), never from model text.
 *
 * Backward compatible: "text" | "number" | "date" still work, and a sheet `note` still renders above the header
 * (deprecated: new callers put the note in `details.caveats` so row 1 is always the header).
 */
export type XlsxCellValue = string | number | boolean | Date | null | undefined;

/** Column types (§3.7). "number" is the legacy alias of "decimal"; "text" | "date" keep their meaning. */
export type XlsxColumnType =
  | "text" | "id" | "integer" | "decimal" | "money" | "unit_price" | "percent" | "hours" | "date" | "datetime"
  | "number";

export type XlsxColumn = {
  key: string;
  label: string;
  /** Excel width in characters; omitted = measured from the content (p95, capped at 50). */
  width?: number;
  type?: XlsxColumnType;
  /** money / unit_price: ISO currency of the column ("ILS" default → "₪"). */
  currency?: string;
  /**
   * money / unit_price in a mixed-currency sheet: the row field that holds each row's ISO currency ("currency").
   * Each cell then gets its own currency format, and a `sum` column gets one סה״כ row per currency (visible rows
   * only, so totals still follow Excel filters). Never put the other currency in as text.
   */
  currencyKey?: string;
  /** Include the column in the SUBTOTAL totals row (numeric types only). */
  sum?: boolean;
  /** Enum translation: raw value → Hebrew label ("raw_material" → "ספק חומר גלם"). */
  labels?: Record<string, string>;
};
export type XlsxSheet = {
  name: string;
  /** @deprecated Put caveats in the workbook `details`; kept so existing exports keep their layout. */
  note?: string;
  columns: XlsxColumn[];
  rows: Array<Record<string, XlsxCellValue>>;
  /** Add a "סה״כ" row with SUBTOTAL(109) on `sum` columns. Defaults to true when any column has `sum`. */
  totals?: boolean;
  /**
   * What one row is, for the totals label: { one: "ספק אחד", many: "ספקים" } → "סה״כ (4 ספקים)". Omitted: inferred
   * when every row is a distinct supplier / customer / file / worker / item / station (by the first column), else
   * "שורות" ("שורה אחת").
   */
  rowNoun?: { one: string; many: string };
};

/**
 * Sheets whose rows are one entity each: the sheet name names the entity ("ספקים", "סיכום לפי ספק", "תיקי יבוא")
 * and so does the first column. Then the totals label counts that noun.
 */
const ENTITY_NOUNS: Array<{ sheet: RegExp; column: RegExp; noun: { one: string; many: string } }> = [
  { sheet: /ספקים|לפי ספק$/, column: /ספק/, noun: { one: "ספק אחד", many: "ספקים" } },
  { sheet: /לקוחות|לפי לקוח$/, column: /לקוח/, noun: { one: "לקוח אחד", many: "לקוחות" } },
  { sheet: /תיקי|תיקים/, column: /תיק/, noun: { one: "תיק אחד", many: "תיקים" } },
  { sheet: /עובדים|לפי עובד$/, column: /עובד/, noun: { one: "עובד אחד", many: "עובדים" } },
  { sheet: /פריטים|לפי פריט$/, column: /פריט/, noun: { one: "פריט אחד", many: "פריטים" } },
  { sheet: /תחנות|לפי תחנה$/, column: /תחנה/, noun: { one: "תחנה אחת", many: "תחנות" } },
];
const ROW_NOUN = { one: "שורה אחת", many: "שורות" };

/** The totals-label noun of a sheet (see XlsxSheet.rowNoun). */
export function sheetRowNoun(sheet: Pick<XlsxSheet, "name" | "columns" | "rows" | "rowNoun">): { one: string; many: string } {
  if (sheet.rowNoun) return sheet.rowNoun;
  const first = sheet.columns[0];
  if (!first || sheet.rows.length === 0) return ROW_NOUN;
  const match = ENTITY_NOUNS.find((entry) => entry.sheet.test(sheet.name) && entry.column.test(first.label));
  if (!match) return ROW_NOUN;
  const values = sheet.rows.map((row) => row[first.key]);
  if (values.some((value) => value === null || value === undefined || value === "")) return ROW_NOUN;
  return new Set(values.map((value) => String(value))).size === values.length ? match.noun : ROW_NOUN;
}

/** "4 ספקים" / "ספק אחד". */
const nounCount = (count: number, noun: { one: string; many: string }) => (count === 1 ? noun.one : `${count.toLocaleString("he-IL")} ${noun.many}`);

/** The "פרטים" sheet (§3.7): who, what, when, from where, and the caveats that change a decision. */
export type XlsxDetails = {
  title: string;
  range?: string | null;
  /** Hebrew filter labels, e.g. { "חיפוש": "למינציה", "ספק": "גטר" }. */
  filters?: Record<string, string> | Array<[string, string]>;
  generatedAt?: Date | string;
  generatedBy?: string | null;
  source?: string | null;
  freshness?: string | null;
  rowCount?: number | null;
  caveats?: string[];
};

export type XlsxWorkbookSpec = { sheets: XlsxSheet[]; creator?: string; details?: XlsxDetails };

export { xlsxFilename } from "./xlsx-filename";

export const XLSX_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Excel sheet names: max 31 chars, no []:*?/\ and unique within the workbook. */
export function safeSheetName(name: string, used: Set<string> = new Set()) {
  const base = (name.replace(/[[\]:*?/\\]/g, " ").replace(/\s+/g, " ").trim() || "גיליון").slice(0, 31);
  let candidate = base;
  for (let index = 2; used.has(candidate); index += 1) candidate = `${base.slice(0, 31 - String(index).length - 1)} ${index}`;
  used.add(candidate);
  return candidate;
}

function toDate(value: XlsxCellValue) {
  if (typeof value !== "string") return null;
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (day) return new Date(Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3])));
  if (!/^\d{4}-\d{2}-\d{2}T/.test(value) || !Number.isFinite(Date.parse(value))) return null;
  // Business date in Israel, stored as a UTC-midnight date so Excel shows the same day everywhere.
  const local = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value));
  return toDate(local);
}

/** Date + time in Israel, stored as wall-clock UTC so Excel shows the same clock everywhere. */
function toDateTime(value: XlsxCellValue) {
  if (value instanceof Date) return value;
  if (typeof value !== "string") return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return toDate(value);
  if (!Number.isFinite(Date.parse(value))) return null;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(value));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return new Date(Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute")));
}

const NUMERIC_TYPES = new Set<XlsxColumnType>(["integer", "decimal", "money", "unit_price", "percent", "hours", "number"]);
export const isNumericColumn = (column: Pick<XlsxColumn, "type">) => Boolean(column.type && NUMERIC_TYPES.has(column.type));

const CURRENCY_SYMBOLS: Record<string, string> = { ILS: "₪", NIS: "₪", USD: "$", EUR: "€", GBP: "£" };
const symbolFor = (currency?: string) => CURRENCY_SYMBOLS[(currency || "ILS").toUpperCase()] ?? (currency || "₪");

/** Hebrew names for ISO currency codes: a currency column never shows "ILS" / "USD" (§3.7 enums). */
export const CURRENCY_LABELS: Record<string, string> = { ILS: "ש״ח", NIS: "ש״ח", USD: "דולר", EUR: "אירו", GBP: "ליש״ט" };
const isCurrencyCodeColumn = (column: XlsxColumn) =>
  (column.type === "text" || !column.type) && (column.key === "currency" || column.key.endsWith("_currency") || column.label === "מטבע");
const rowCurrency = (value: XlsxCellValue) => (typeof value === "string" && value.trim() ? value.trim().toUpperCase() : "ILS");

/** numFmt per column type (§3.7). No "#,##0.##" (it prints "5,000."). */
export function numFmtFor(column: Pick<XlsxColumn, "type" | "currency">): string | undefined {
  switch (column.type) {
    case "integer": return "#,##0";
    case "decimal":
    case "number": return "#,##0.00";
    case "hours": return "#,##0.00";
    case "money": return `#,##0.00 "${symbolFor(column.currency)}"`;
    case "unit_price": return `#,##0.00## "${symbolFor(column.currency)}"`;
    case "percent": return "0.0%";
    case "date": return "dd/mm/yyyy";
    case "datetime": return "dd/mm/yyyy hh:mm";
    case "id": return "@";
    default: return undefined;
  }
}

function cellValue(column: XlsxColumn, value: XlsxCellValue): ExcelJS.CellValue {
  if (value === null || value === undefined || value === "") return null;
  if (column.labels && typeof value === "string" && column.labels[value] !== undefined) return column.labels[value];
  if (isCurrencyCodeColumn(column) && typeof value === "string" && CURRENCY_LABELS[value.trim().toUpperCase()]) return CURRENCY_LABELS[value.trim().toUpperCase()];
  if (column.type === "date") return value instanceof Date ? value : toDate(value) ?? String(value);
  if (column.type === "datetime") return toDateTime(value) ?? String(value);
  if (column.type === "id") return String(value);
  if (isNumericColumn(column)) {
    const number = typeof value === "number" ? value : Number(value);
    // Unknown is a blank cell, never text in a numeric column (the legacy "number" type kept its text fallback).
    if (Number.isFinite(number)) return number;
    return column.type === "number" ? String(value) : null;
  }
  if (value instanceof Date) return value;
  return typeof value === "boolean" ? (value ? "כן" : "לא") : value;
}

/** Display length of a value for width measuring. */
const textLength = (column: XlsxColumn, value: ExcelJS.CellValue) => {
  if (value === null || value === undefined) return 0;
  if (value instanceof Date) return column.type === "datetime" ? 16 : 10;
  if (typeof value === "number") return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value).length + (column.type === "money" || column.type === "unit_price" ? 2 : 0);
  return String(value).length;
};

/** Width from the content: p95 of the cell lengths, at least the header, capped at 50. */
function measuredWidth(column: XlsxColumn, values: ExcelJS.CellValue[]) {
  if (column.width) return column.width;
  const lengths = values.map((value) => textLength(column, value)).sort((a, b) => a - b);
  const p95 = lengths.length ? lengths[Math.min(lengths.length - 1, Math.floor(lengths.length * 0.95))] : 0;
  return Math.min(50, Math.max(8, column.label.length + 2, p95 + 2));
}

const columnLetter = (index: number) => {
  let n = index;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
};

export function buildWorkbook(spec: XlsxWorkbookSpec): ExcelJS.Workbook {
  const book = new ExcelJS.Workbook();
  book.creator = spec.creator ?? "Gestelit";
  book.created = new Date();
  const used = new Set<string>();
  for (const sheetSpec of spec.sheets) {
    const sheet = book.addWorksheet(safeSheetName(sheetSpec.name, used), { views: [{ rightToLeft: true }] });
    const width = Math.max(1, sheetSpec.columns.length);
    let headerRow = 1;
    if (sheetSpec.note) {
      const note = sheet.getRow(1);
      note.getCell(1).value = sheetSpec.note;
      note.getCell(1).alignment = { wrapText: true, vertical: "top", horizontal: "right" };
      note.getCell(1).font = { italic: true, color: { argb: "FF475569" } };
      if (width > 1) sheet.mergeCells(1, 1, 1, width);
      note.height = Math.min(120, 18 * Math.max(1, Math.ceil(sheetSpec.note.length / Math.max(40, width * 14))));
      headerRow = 2;
    }
    const header = sheet.getRow(headerRow);
    const values = sheetSpec.rows.map((row) => sheetSpec.columns.map((column) => cellValue(column, row[column.key])));
    sheetSpec.columns.forEach((column, index) => {
      const cell = header.getCell(index + 1);
      cell.value = column.label;
      cell.font = { bold: true };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F1F3" } };
      cell.alignment = { horizontal: isNumericColumn(column) ? "left" : "right", vertical: "middle" };
      cell.border = { bottom: { style: "thin", color: { argb: "FFC9C9CF" } } };
      const sheetColumn = sheet.getColumn(index + 1);
      sheetColumn.width = column.width ?? (column.type === "text" || !column.type ? measuredWidth(column, values.map((row) => row[index])) : Math.max(measuredWidth(column, values.map((row) => row[index])), column.type === "date" ? 12 : 10));
      const numFmt = numFmtFor(column);
      if (numFmt) sheetColumn.numFmt = numFmt;
    });
    for (const row of values) sheet.addRow(row);
    // The header row keeps its plain format even though the column carries a number format.
    header.eachCell((cell) => { cell.numFmt = "@"; });
    const firstData = headerRow + 1;
    const lastData = headerRow + sheetSpec.rows.length;
    // Mixed-currency money: each cell in its row's own currency.
    sheetSpec.columns.forEach((column, index) => {
      if (!column.currencyKey || (column.type !== "money" && column.type !== "unit_price")) return;
      sheetSpec.rows.forEach((row, rowIndex) => {
        const cell = sheet.getRow(firstData + rowIndex).getCell(index + 1);
        cell.numFmt = numFmtFor({ type: column.type, currency: rowCurrency(row[column.currencyKey!]) }) ?? "";
      });
    });
    const sumColumns = sheetSpec.columns.filter((column) => column.sum && isNumericColumn(column));
    if ((sheetSpec.totals ?? sumColumns.length > 0) && sumColumns.length && sheetSpec.rows.length) {
      addTotalsRows(sheet, sheetSpec, firstData, lastData);
    }
    sheet.views = [{ rightToLeft: true, state: "frozen", ySplit: headerRow, xSplit: 0 }];
    if (sheetSpec.rows.length && sheetSpec.columns.length)
      sheet.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: lastData, column: sheetSpec.columns.length } };
  }
  if (spec.details) addDetailsSheet(book, spec.details, used);
  if (!spec.sheets.length && !spec.details) book.addWorksheet("ריק", { views: [{ rightToLeft: true }] });
  return book;
}

/**
 * The סה״כ row(s). One row with SUBTOTAL(109) per `sum` column; a money column with `currencyKey` over rows in more
 * than one currency gets one row per currency instead (visible rows of that currency only:
 * SUMPRODUCT(SUBTOTAL(109, OFFSET(cell)) × (currency = code))), so the sheet never adds shekels to dollars.
 */
function addTotalsRows(sheet: ExcelJS.Worksheet, sheetSpec: XlsxSheet, firstData: number, lastData: number) {
  const columns = sheetSpec.columns;
  const currencyColumnIndex = (key: string) => columns.findIndex((column) => column.key === key);
  const mixedKeys = new Set<string>();
  for (const column of columns) {
    if (!column.sum || !column.currencyKey || !isNumericColumn(column)) continue;
    const codes = new Set(sheetSpec.rows.map((row) => rowCurrency(row[column.currencyKey!])));
    if (codes.size > 1) mixedKeys.add(column.currencyKey);
  }
  const codesFor = (key: string) => {
    const counts = new Map<string, number>();
    for (const row of sheetSpec.rows) counts.set(rowCurrency(row[key]), (counts.get(rowCurrency(row[key])) ?? 0) + 1);
    return Array.from(counts.entries()).sort(([a], [b]) => (a === "ILS" ? -1 : b === "ILS" ? 1 : a.localeCompare(b)));
  };
  const style = (row: ExcelJS.Row, first: boolean) => row.eachCell({ includeEmpty: true }, (cell) => {
    cell.font = { bold: true };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F1F3" } };
    if (first) cell.border = { top: { style: "double", color: { argb: "FFC9C9CF" } } };
  });
  const range = (letter: string) => `${letter}${firstData}:${letter}${lastData}`;

  if (!mixedKeys.size) {
    const totals = sheet.addRow([]);
    totals.getCell(1).value = `סה״כ (${nounCount(sheetSpec.rows.length, sheetRowNoun(sheetSpec))})`;
    columns.forEach((column, index) => {
      if (!column.sum || !isNumericColumn(column)) return;
      totals.getCell(index + 1).value = { formula: `SUBTOTAL(109,${range(columnLetter(index + 1))})` };
      if (column.currencyKey && (column.type === "money" || column.type === "unit_price")) {
        totals.getCell(index + 1).numFmt = numFmtFor({ type: column.type, currency: rowCurrency(sheetSpec.rows[0]?.[column.currencyKey]) }) ?? "";
      }
    });
    style(totals, true);
    return;
  }

  // One row per currency of the (first) mixed currency field.
  const key = Array.from(mixedKeys)[0];
  const keyIndex = currencyColumnIndex(key);
  codesFor(key).forEach(([code, count], rowIndex) => {
    const totals = sheet.addRow([]);
    totals.getCell(1).value = `סה״כ ${symbolFor(code)} (${nounCount(count, sheetRowNoun(sheetSpec))})`;
    columns.forEach((column, index) => {
      if (!column.sum || !isNumericColumn(column)) return;
      const letter = columnLetter(index + 1);
      const cell = totals.getCell(index + 1);
      if (column.currencyKey === key) {
        if (keyIndex >= 0) {
          const currencyRange = range(columnLetter(keyIndex + 1));
          const label = String(cellValue(columns[keyIndex], code) ?? code).replace(/"/g, '""');
          cell.value = {
            formula: `SUMPRODUCT(SUBTOTAL(109,OFFSET(${letter}${firstData},ROW(${range(letter)})-ROW(${letter}${firstData}),0)),--(${currencyRange}="${label}"))`,
          };
        } else {
          // The currency field is not a column: a fixed total for this currency.
          cell.value = sheetSpec.rows.reduce((sum, row) => {
            const value = Number(row[column.key]);
            return rowCurrency(row[key]) === code && Number.isFinite(value) ? sum + value : sum;
          }, 0);
        }
        cell.numFmt = numFmtFor({ type: column.type, currency: code }) ?? "";
      } else if (!column.currencyKey && rowIndex === 0) {
        // Quantities and other single-unit sums: once, on the first total row.
        cell.value = { formula: `SUBTOTAL(109,${range(letter)})` };
      }
    });
    style(totals, rowIndex === 0);
  });
}

const DETAILS_SHEET = "פרטים";

function addDetailsSheet(book: ExcelJS.Workbook, details: XlsxDetails, used: Set<string>) {
  const sheet = book.addWorksheet(safeSheetName(DETAILS_SHEET, used), { views: [{ rightToLeft: true }] });
  const generatedAt = details.generatedAt ? new Date(details.generatedAt) : new Date();
  const filters = Array.isArray(details.filters) ? details.filters : Object.entries(details.filters ?? {});
  const rows: Array<[string, ExcelJS.CellValue]> = [
    ["כותרת", details.title],
    ["טווח", details.range ?? null],
    ["סינון", filters.length ? filters.map(([key, value]) => `${key}: ${value}`).join(" · ") : "ללא"],
    ["הופק", toDateTime(generatedAt.toISOString())],
    ["הופק על ידי", details.generatedBy ?? null],
    ["מקור", details.source ?? null],
    ["עדכניות BINA", details.freshness ?? null],
    ["מספר שורות", details.rowCount ?? null],
  ];
  for (const caveat of details.caveats ?? []) rows.push(["הערה", caveat]);
  for (const [label, value] of rows) {
    if (value === null || value === undefined || value === "") continue;
    const row = sheet.addRow([label, value]);
    row.getCell(1).font = { bold: true };
    row.getCell(2).alignment = { wrapText: true, vertical: "top", horizontal: "right" };
    if (value instanceof Date) row.getCell(2).numFmt = "dd/mm/yyyy hh:mm";
  }
  sheet.getColumn(1).width = 16;
  sheet.getColumn(2).width = 80;
}


export async function buildWorkbookBuffer(spec: XlsxWorkbookSpec): Promise<Uint8Array> {
  return new Uint8Array(await buildWorkbook(spec).xlsx.writeBuffer());
}

/** Browser build: the same workbook as a Blob (used by kit ExportButton through a lazy import of this module). */
export async function buildWorkbookBlob(spec: XlsxWorkbookSpec): Promise<Blob> {
  const buffer = await buildWorkbook(spec).xlsx.writeBuffer();
  return new Blob([buffer as ArrayBuffer], { type: XLSX_CONTENT_TYPE });
}

/** Browser download of a built workbook. */
export async function downloadWorkbook(spec: XlsxWorkbookSpec, filename: string) {
  const blob = await buildWorkbookBlob(spec);
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename.endsWith(".xlsx") ? filename : `${filename}.xlsx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Download response; the ASCII fallback name keeps old browsers happy, filename* carries Hebrew. */
export function xlsxResponse(body: Uint8Array, filename: string) {
  // Hebrew is stripped from the fallback: keep what is left (dates, Latin words) behind a neutral "gestelit-" prefix,
  // never a name that starts with "-" ("-1.1.2026-10.12.2026.xlsx").
  const stem = filename.replace(/\.xlsx$/i, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-+/g, "-").replace(/^[-.]+|[-.]+$/g, "");
  const ascii = `${/^gestelit/i.test(stem) ? stem : ["gestelit", stem].filter(Boolean).join("-")}.xlsx`;
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": XLSX_CONTENT_TYPE,
      "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Cache-Control": "no-store",
    },
  });
}
