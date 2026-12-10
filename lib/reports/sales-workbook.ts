import "server-only";

import type ExcelJS from "exceljs";
import { buildWorkbook, type XlsxColumn, type XlsxDetails, type XlsxSheet } from "@/lib/export/xlsx";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
import type { SalesListParams, SalesReportActivityRow, SalesReportData } from "@/lib/data/sales-log";
import { DORMANCY, eventTypeLabel, touchLabelText, type DormancyBucket } from "@/lib/sales/labels";

/**
 * The sales Excel (activity on /sales/activity, the team on /sales/team, the admin sales log) through the shared
 * §3.7 contract (lib/export/xlsx.ts): row 1 is always the header, typed columns, real dates, a סה״כ row with
 * SUBTOTAL(109) per currency, sheet order פירוט → סיכומים → פרטים, and a Hebrew file name.
 * The activity sheet keeps the 9 Dec meeting rule: full notes, wrapped, rows tall enough to read them.
 */

const statusLabels: Record<string, string> = {
  new: "חדש",
  open: "פתוח",
  follow_up: "צריך לחזור",
  won: "נסגר",
  lost: "לא נסגר",
  done: "בוצע",
};

export type SalesWorkbookOptions = {
  /** admin = team-wide; personal = entries the user logged; my_customers = every entry on the user's customers. */
  scope: "admin" | "personal" | "my_customers";
  ownerName?: string;
  filters?: SalesListParams;
  /** File/details title ("פעילות הצוות"); defaults from the scope. */
  area?: string;
};

/** Approximate characters per line of a wrapped Arial 10 cell of the given Excel column width. */
const CHARS_PER_WIDTH_UNIT = 1.1;
const LINE_HEIGHT_POINTS = 13;
const MIN_ROW_HEIGHT = 20;
/** Excel's maximum row height. */
export const MAX_ROW_HEIGHT = 409;

/**
 * Row height (points) that shows every line of the wrapped cells. Excel does not grow a row for wrapped text
 * written by a library, so the height is set from the text: lines per cell = sum over its paragraphs of
 * ceil(length / characters per line); the tallest cell wins, capped at Excel's maximum.
 */
export function estimateWrappedRowHeight(cells: Array<[text: string | null | undefined, width: number]>) {
  let lines = 1;
  for (const [text, width] of cells) {
    if (!text) continue;
    const perLine = Math.max(1, Math.floor(width * CHARS_PER_WIDTH_UNIT));
    const cellLines = String(text).split(/\r?\n/).reduce((sum, paragraph) => sum + Math.max(1, Math.ceil(paragraph.length / perLine)), 0);
    lines = Math.max(lines, cellLines);
  }
  return Math.min(MAX_ROW_HEIGHT, Math.max(MIN_ROW_HEIGHT, lines * LINE_HEIGHT_POINTS + 6));
}

/** The activity sheet's columns, in order. Long text columns have a fixed width and wrap. */
export const ACTIVITY_SHEET_COLUMNS = [
  { key: "event_at", label: "תאריך ושעה", type: "datetime" },
  { key: "customer_name", label: "לקוח", width: 24 },
  { key: "customer_code", label: "קוד לקוח", type: "id" },
  { key: "nature", label: "מהות", type: "text" },
  { key: "contact_reason", label: "סיבה", width: 20 },
  { key: "status", label: "מצב", type: "text", labels: statusLabels },
  { key: "raw_note", label: "הערות", width: 60 },
  { key: "ai_next_action", label: "צעד הבא", width: 32 },
  { key: "next_action_date", label: "מועד חזרה", type: "date" },
  { key: "salesperson", label: "רושם", type: "text" },
  { key: "account_manager", label: "מנהל לקוח", type: "text" },
  { key: "contact_person", label: "איש קשר", type: "text" },
  { key: "contact_occurred", label: "קשר בפועל", type: "text" },
  { key: "ai_summary", label: "סיכום AI", width: 40 },
  { key: "currency", label: "מטבע", type: "text" },
  { key: "estimated_revenue", label: "פייפליין", type: "money", currencyKey: "currency", sum: true },
  { key: "actual_revenue", label: "הכנסה בפועל", type: "money", currencyKey: "currency", sum: true },
  { key: "customer_group", label: "קבוצה", type: "text" },
  { key: "area", label: "אזור", type: "text" },
] as const satisfies readonly XlsxColumn[];

const WRAPPED = ["raw_note", "ai_next_action", "ai_summary", "contact_reason", "customer_name"] as const;
const widthOf = (key: (typeof WRAPPED)[number]) => (ACTIVITY_SHEET_COLUMNS as readonly XlsxColumn[]).find((column) => column.key === key)?.width ?? 20;

const numberOrNull = (value: unknown) => {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const nature = (row: SalesReportActivityRow) => touchLabelText(row.touch_label) ?? eventTypeLabel(row.event_type);

function activitySheet(report: SalesReportData): XlsxSheet {
  return {
    // §3.7: the detail sheet is always "פירוט" (the summaries follow it, then פרטים).
    name: "פירוט",
    columns: ACTIVITY_SHEET_COLUMNS.map((column) => ({ ...column }) as XlsxColumn),
    rowNoun: { one: "פעילות אחת", many: "פעילויות" },
    rows: report.rows.map((row) => ({
      event_at: row.event_at,
      customer_name: row.customer_name,
      customer_code: row.customer_code,
      nature: nature(row),
      contact_reason: row.contact_reason ?? null,
      status: row.status,
      raw_note: row.raw_note,
      ai_next_action: row.ai_next_action,
      next_action_date: row.next_action_date,
      salesperson: row.salesperson,
      account_manager: row.account_manager ?? null,
      contact_person: row.contact_person,
      // Unknown is blank, not "לא סומן" (§3.7 unknowns).
      contact_occurred: row.contact_occurred === true ? "כן" : row.contact_occurred === false ? "לא" : null,
      ai_summary: row.ai_summary,
      currency: row.currency || "ILS",
      estimated_revenue: numberOrNull(row.estimated_revenue),
      actual_revenue: numberOrNull(row.actual_revenue),
      customer_group: row.customer_group,
      area: row.area,
    })),
  };
}

function repSheet(report: SalesReportData, personal: boolean): XlsxSheet {
  const reps = report.summary.analytics.reps;
  const unique = new Set(reps.map((rep) => rep.salesperson)).size === reps.length;
  return {
    name: personal ? "סיכום שלי" : "סיכום לפי איש מכירות",
    rowNoun: unique ? { one: "איש מכירות אחד", many: "אנשי מכירות" } : undefined,
    columns: [
      { key: "salesperson", label: "איש מכירות", type: "text" },
      { key: "currency", label: "מטבע", type: "text" },
      { key: "activityCount", label: "פעילויות", type: "integer", sum: true },
      { key: "uniqueClients", label: "לקוחות", type: "integer" },
      { key: "wonCount", label: "נסגרו", type: "integer", sum: true },
      { key: "lostCount", label: "לא נסגרו", type: "integer", sum: true },
      { key: "conversionRate", label: "אחוז זכייה", type: "percent" },
      { key: "overdueFollowUps", label: "חזרות באיחור", type: "integer", sum: true },
      { key: "estimatedPipeline", label: "פייפליין", type: "money", currencyKey: "currency", sum: true },
      { key: "wonRevenue", label: "הכנסה שנסגרה", type: "money", currencyKey: "currency", sum: true },
      { key: "lastActivityAt", label: "פעילות אחרונה", type: "datetime" },
    ],
    rows: reps
      .slice()
      .sort((a, b) => b.activityCount - a.activityCount || a.salesperson.localeCompare(b.salesperson, "he"))
      .map((rep) => ({
        salesperson: rep.salesperson,
        currency: rep.currency || "ILS",
        activityCount: rep.activityCount,
        uniqueClients: rep.uniqueClients,
        wonCount: rep.wonCount,
        lostCount: rep.lostCount,
        // A win rate with no decided deals is unknown, not 0%.
        conversionRate: rep.wonCount + rep.lostCount > 0 ? rep.conversionRate : null,
        overdueFollowUps: rep.overdueFollowUps,
        estimatedPipeline: rep.estimatedPipeline || null,
        wonRevenue: rep.wonRevenue || null,
        lastActivityAt: rep.lastActivityAt,
      })),
  };
}

/** Per customer (and currency): how much activity, the last touch, open follow-ups, money. Sorted by activity. */
function customerSheet(report: SalesReportData): XlsxSheet {
  type Acc = {
    customer: string; code: number | null; currency: string; activities: number; open: number; won: number;
    last: string | null; pipeline: number; revenue: number; manager: string | null;
  };
  const map = new Map<string, Acc>();
  for (const row of report.rows) {
    const currency = row.currency || "ILS";
    const key = `${row.customer_code ?? row.local_client_id ?? row.customer_name}|${currency}`;
    const acc = map.get(key) ?? {
      customer: row.customer_name, code: row.customer_code, currency, activities: 0, open: 0, won: 0, last: null, pipeline: 0, revenue: 0,
      manager: row.account_manager ?? null,
    };
    acc.activities += 1;
    if (row.status === "follow_up" || row.status === "open" || row.status === "new") acc.open += 1;
    if (row.status === "won") acc.won += 1;
    if (!acc.last || row.event_at > acc.last) acc.last = row.event_at;
    acc.pipeline += numberOrNull(row.estimated_revenue) ?? 0;
    acc.revenue += numberOrNull(row.actual_revenue) ?? 0;
    map.set(key, acc);
  }
  const rows = Array.from(map.values()).sort((a, b) => b.activities - a.activities || (b.last ?? "").localeCompare(a.last ?? ""));
  return {
    name: "סיכום לפי לקוח",
    columns: [
      { key: "customer", label: "לקוח", type: "text" },
      { key: "code", label: "קוד לקוח", type: "id" },
      { key: "manager", label: "מנהל לקוח", type: "text" },
      { key: "currency", label: "מטבע", type: "text" },
      { key: "activities", label: "פעילויות", type: "integer", sum: true },
      { key: "open", label: "פתוחות", type: "integer", sum: true },
      { key: "won", label: "נסגרו", type: "integer", sum: true },
      { key: "pipeline", label: "פייפליין", type: "money", currencyKey: "currency", sum: true },
      { key: "revenue", label: "הכנסה בפועל", type: "money", currencyKey: "currency", sum: true },
      { key: "last", label: "פעילות אחרונה", type: "datetime" },
    ],
    rows: rows.map((row) => ({
      customer: row.customer,
      code: row.code,
      manager: row.manager,
      currency: row.currency,
      activities: row.activities,
      open: row.open,
      won: row.won,
      pipeline: row.pipeline || null,
      revenue: row.revenue || null,
      last: row.last,
    })),
  };
}

const dayLabel = (iso: string) => {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(iso));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return `${get("day")}.${get("month")}.${get("year")}`;
};

const COVERAGE_LABELS: Record<string, string> = { gestelit_only: "דיווחי Gestelit בלבד" };

function filterLabels(filters: SalesListParams, options: SalesWorkbookOptions): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  if (options.scope === "personal") out.push(["רושם", options.ownerName ?? "המשתמש המחובר"]);
  if (options.scope === "my_customers") out.push(["מנהל לקוח", options.ownerName ?? "המשתמש המחובר"]);
  if (filters.salesperson) out.push(["איש מכירות", filters.salesperson]);
  if (filters.client) out.push(["לקוח", filters.client]);
  if (filters.search) out.push(["חיפוש", filters.search]);
  if (filters.eventType) out.push(["מהות", eventTypeLabel(filters.eventType)]);
  if (filters.status) out.push(["מצב", statusLabels[filters.status] ?? filters.status]);
  if (filters.accountManager) out.push(["מנהל לקוח", filters.accountManager]);
  if (filters.customerGroup) out.push(["קבוצת לקוח", filters.customerGroup]);
  if (filters.area) out.push(["אזור", filters.area]);
  if (filters.dormancyBucket) out.push(["מצב קשר", DORMANCY[filters.dormancyBucket as DormancyBucket]?.label ?? filters.dormancyBucket]);
  if (filters.coverage) out.push(["כיסוי נתונים", COVERAGE_LABELS[filters.coverage] ?? filters.coverage]);
  return out;
}

export function salesWorkbookArea(options: Pick<SalesWorkbookOptions, "scope" | "area">) {
  if (options.area) return options.area;
  return options.scope === "admin" ? "פעילות מכירות" : options.scope === "my_customers" ? "פעילות הלקוחות שלי" : "הפעילות שלי";
}

/** "{area} {search?} {from}–{to}.xlsx" for this report (§3.7). */
export function salesWorkbookFilename(report: Pick<SalesReportData, "dateFrom" | "dateTo">, options: Pick<SalesWorkbookOptions, "scope" | "area" | "filters">) {
  return xlsxFilename(salesWorkbookArea(options), { search: options.filters?.search ?? null, from: report.dateFrom, to: report.dateTo });
}

function details(report: SalesReportData, options: SalesWorkbookOptions): XlsxDetails {
  const quality = report.summary.analytics.dataQuality;
  const caveats = [
    "רושם = מי שתיעד את הפעילות; מנהל לקוח = הבעלים הקבוע של הלקוח. ההערות מלאות, בלי קיצור.",
    "סכומים נשמרים במטבע המקורי; הסה״כ מחושב לכל מטבע בנפרד.",
    `איכות דיווח: שיוך לקוח לאינדקס ${quality.clientLinkRate}% · סכום ${quality.valueCaptureRate}% · איש קשר ${quality.contactCaptureRate}% · צעד הבא ${quality.nextActionRate}% · תוצאה ${quality.outcomeClosureRate}%.`,
    "היסטוריית CRM מ-BINA לא מחוברת: הקובץ מכיל את הפעילות שתועדה ב-Gestelit בטווח.",
  ];
  if (report.summary.analytics.isTruncated) caveats.unshift("הטווח גדול מהמותר לקובץ אחד: לא כל השורות נכללו. צמצמו את הטווח.");
  return {
    title: salesWorkbookArea(options),
    range: `${dayLabel(report.dateFrom)}–${dayLabel(report.dateTo)}`,
    filters: filterLabels(options.filters ?? {}, options),
    generatedAt: report.generatedAt,
    generatedBy: options.ownerName ?? null,
    source: "דיווחי מכירות ב-Gestelit",
    rowCount: report.rows.length,
    caveats,
  };
}

/** Wrap the long text columns of the activity sheet and size each row to its text (Excel won't). */
function wrapActivitySheet(sheet: ExcelJS.Worksheet, report: SalesReportData) {
  const index = (key: string) => ACTIVITY_SHEET_COLUMNS.findIndex((column) => column.key === key) + 1;
  const wrapped = WRAPPED.map(index);
  report.rows.forEach((item, rowIndex) => {
    const row = sheet.getRow(rowIndex + 2);
    for (const column of wrapped) row.getCell(column).alignment = { wrapText: true, vertical: "top", horizontal: "right" };
    row.height = estimateWrappedRowHeight([
      [item.raw_note, widthOf("raw_note")],
      [item.ai_next_action, widthOf("ai_next_action")],
      [item.ai_summary, widthOf("ai_summary")],
      [item.contact_reason, widthOf("contact_reason")],
      [item.customer_name, widthOf("customer_name")],
    ]);
  });
}

export async function createSalesWorkbook(report: SalesReportData, options: SalesWorkbookOptions) {
  const personal = options.scope !== "admin";
  const workbook = buildWorkbook({
    creator: "Gestelit",
    // פירוט → סיכומים → פרטים; the activity list is the sheet the file opens on (9 Dec meeting).
    sheets: [activitySheet(report), repSheet(report, personal), customerSheet(report)],
    details: details(report, options),
  });
  workbook.created = new Date(report.generatedAt);
  workbook.modified = new Date(report.generatedAt);
  workbook.calcProperties.fullCalcOnLoad = true;
  const activity = workbook.getWorksheet("פירוט");
  if (activity) wrapActivitySheet(activity, report);
  workbook.views = [{ x: 0, y: 0, width: 20000, height: 12000, firstSheet: 0, activeTab: 0, visibility: "visible" }];

  const bytes = await workbook.xlsx.writeBuffer();
  return Buffer.from(bytes);
}

/**
 * Download response. filename* (Hebrew) comes first so clients that read the first filename token get the Hebrew
 * name; the ASCII fallback follows for old browsers.
 */
export function salesWorkbookResponse(body: Buffer, filename: string) {
  const stem = filename.replace(/\.xlsx$/i, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-+/g, "-").replace(/^[-.]+|[-.]+$/g, "");
  const ascii = `gestelit-sales${stem ? `-${stem}` : ""}.xlsx`;
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}; filename="${ascii}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
