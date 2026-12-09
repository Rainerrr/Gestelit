import ExcelJS from "exceljs";

/**
 * Shared Excel builder: every sheet is right-to-left, has a bold frozen header
 * with Hebrew labels, and an optional explanatory note row above the header.
 * Numbers stay numbers and ISO dates become real Excel dates, so the user can
 * sort, filter and sum in Excel. Values come from the caller (the DB), never
 * from model text.
 */
export type XlsxCellValue = string | number | boolean | null | undefined;
export type XlsxColumn = {
  key: string;
  label: string;
  width?: number;
  /** date: ISO yyyy-mm-dd (or full timestamp) shown as dd/mm/yyyy; number: numeric format. */
  type?: "text" | "number" | "date";
};
export type XlsxSheet = {
  name: string;
  note?: string;
  columns: XlsxColumn[];
  rows: Array<Record<string, XlsxCellValue>>;
};
export type XlsxWorkbookSpec = { sheets: XlsxSheet[]; creator?: string };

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

function cellValue(column: XlsxColumn, value: XlsxCellValue): ExcelJS.CellValue {
  if (value === null || value === undefined || value === "") return null;
  if (column.type === "date") return toDate(value) ?? String(value);
  if (column.type === "number") {
    const number = typeof value === "number" ? value : Number(value);
    return Number.isFinite(number) ? number : String(value);
  }
  return typeof value === "boolean" ? (value ? "כן" : "לא") : value;
}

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
    sheetSpec.columns.forEach((column, index) => {
      const cell = header.getCell(index + 1);
      cell.value = column.label;
      cell.font = { bold: true };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } };
      cell.alignment = { horizontal: "right", vertical: "middle" };
      cell.border = { bottom: { style: "thin", color: { argb: "FFCBD5E1" } } };
      const sheetColumn = sheet.getColumn(index + 1);
      sheetColumn.width = column.width ?? (column.type === "date" ? 13 : column.type === "number" ? 12 : 22);
      if (column.type === "date") sheetColumn.numFmt = "dd/mm/yyyy";
      if (column.type === "number") sheetColumn.numFmt = "#,##0.##";
    });
    for (const row of sheetSpec.rows) sheet.addRow(sheetSpec.columns.map((column) => cellValue(column, row[column.key])));
    // The header row keeps its plain format even though the column carries a number format.
    header.eachCell((cell) => { cell.numFmt = "@"; });
    sheet.views = [{ rightToLeft: true, state: "frozen", ySplit: headerRow, xSplit: 0 }];
    if (sheetSpec.rows.length && sheetSpec.columns.length)
      sheet.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: headerRow, column: sheetSpec.columns.length } };
  }
  if (!spec.sheets.length) book.addWorksheet("ריק", { views: [{ rightToLeft: true }] });
  return book;
}

export async function buildWorkbookBuffer(spec: XlsxWorkbookSpec): Promise<Uint8Array> {
  return new Uint8Array(await buildWorkbook(spec).xlsx.writeBuffer());
}

/** Download response; the ASCII fallback name keeps old browsers happy, filename* carries Hebrew. */
export function xlsxResponse(body: Uint8Array, filename: string) {
  const ascii = filename.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-+/g, "-") || "gestelit.xlsx";
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": XLSX_CONTENT_TYPE,
      "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Cache-Control": "no-store",
    },
  });
}
