import type { XlsxColumn, XlsxSheet, XlsxWorkbookSpec } from "@/lib/export/xlsx";
import { validateSalesAnalyticsPlan, type SalesAnalyticsPlan } from "@/lib/ai/query/plan";
import { runSalesAnalyticsQuery, type SalesQueryResult } from "@/lib/ai/query/sales-execute";
import { AI_TABLE_PREVIEW_ROWS, type AiTableArtifact, type AiTableCell, type AiTableColumn } from "@/lib/ai/tables/types";
import { fetchSalesTeamSummary, type SalesTeamRepSummary } from "@/lib/data/sales-team-summary";
import { resolveSalesActivityPeriod } from "@/lib/sales/activity-period";
import { addDays, israelDate } from "@/lib/sales/dates";
import { date as displayDate } from "@/lib/format/display";
import { clampInactiveDays, fetchInactiveCustomersForViewer, type InactiveDeps } from "@/lib/ai/tables/sales-inactive";

/**
 * Sales activity table (A5): when the sales chat lists recorded activity rows
 * ("מה רשמתי מול X בחודש Y"), the validated query plan is stored as the spec
 * (kind sales_activity). The download re-runs it with the signed-in user's id
 * and the scope the user holds NOW (a demoted manager falls back to personal).
 */
export const SALES_TABLE_ROW_LIMIT = 200; // the RPC's own maximum
/**
 * v1 = a validated plan (a row listing, or a grouped count); v2 = the team board per rep for a period (§6.10, A4:
 * the same rows and columns as /sales/team, so the file replaces the board export and its totals equal the board's).
 */
export type SalesActivityTableSpec =
  | { v: 1; plan: SalesAnalyticsPlan; scope: "personal" | "team" }
  | { v: 2; board: { from: string; to: string }; scope: "team" }
  /** v3 = the viewer's customers WITHOUT recorded activity in the last `days` days (never the inverse). */
  | { v: 3; inactive: { days: number }; scope: "personal" | "team" };

/* ---------- Team board per rep (§6.10) ---------- */

/** "ב-30 הימים האחרונים" / "חודש" = the board's month: the last 30 Israel days, today included. */
export function lastDays(days: number, now: Date = new Date()) {
  const to = israelDate(now);
  return { from: addDays(to, -(days - 1)), to };
}

export type SalesBoardRow = Record<string, string | number | null>;

/** One board row (the same fields as the /sales/team rep row): counts, outcomes, win %, ILS invoiced, overdue. */
export function boardRow(rep: SalesTeamRepSummary): SalesBoardRow {
  const won = rep.by_outcome?.won ?? 0;
  const lost = rep.by_outcome?.lost ?? 0;
  const ils = (rep.invoiced ?? []).find((item) => !item.currency || /^(ILS|NIS)$/i.test(item.currency) || item.currency === "UNKNOWN");
  return {
    salesperson: rep.name,
    activities: rep.activities,
    call: rep.by_type?.call ?? 0,
    meeting: rep.by_type?.meeting ?? 0,
    email: rep.by_type?.email ?? 0,
    meeting_set: rep.by_outcome?.meeting_set ?? 0,
    quote_sent: rep.by_outcome?.quote_sent ?? 0,
    won,
    lost,
    win_rate: won + lost > 0 ? Math.round((won / (won + lost)) * 1000) / 1000 : null,
    // No ILS invoice in the period = "—" (as on the board), never a 0 that reads as a measured zero.
    invoiced_amount: rep.invoiced === null || !ils ? null : ils.total_amount ?? null,
    invoice_count: rep.invoiced === null ? null : ils?.invoice_count ?? 0,
    overdue: rep.overdue_follow_ups ?? 0,
  };
}

/**
 * The team board for a period, per rep. The caller must hold the team view: the admin tool (portal admin) and the
 * sales chat / download only with sales_team_view. fetchSalesTeamSummary re-checks it for the owner counts.
 */
export async function fetchSalesBoardRows(viewerId: string, range: { from: string; to: string }) {
  const period = resolveSalesActivityPeriod({ period: "custom", dateFrom: range.from, dateTo: range.to })!;
  const summary = await fetchSalesTeamSummary(viewerId, period);
  const rows = summary.reps.map(boardRow);
  return { rows, total: summary.totals.activities, complete: summary.complete, range: { from: period.fromDate, to: period.toDate } };
}

const BOARD_COLUMNS: AiTableColumn[] = [
  { key: "salesperson", label: "נציג" },
  { key: "activities", label: "פעילויות", type: "integer", sum: true },
  { key: "call", label: "שיחות", type: "integer", sum: true },
  { key: "meeting", label: "פגישות", type: "integer", sum: true },
  { key: "email", label: "מיילים", type: "integer", sum: true },
  { key: "meeting_set", label: "פגישות שנקבעו", type: "integer", sum: true },
  { key: "quote_sent", label: "הצעות", type: "integer", sum: true },
  { key: "won", label: "נסגרו", type: "integer", sum: true },
  { key: "lost", label: "לא נסגרו", type: "integer", sum: true },
  { key: "win_rate", label: "אחוז זכייה", type: "percent" },
  { key: "invoiced_amount", label: "חשבוניות (₪)", type: "money", sum: true },
  { key: "invoice_count", label: "מס׳ חשבוניות", type: "integer", sum: true },
  { key: "overdue", label: "חזרות באיחור", type: "integer", sum: true },
];

/** The same columns as the admin "לקוחות BINA בלי פעילות 60 יום" table (registry kind sales_inactive). */
const INACTIVE_COLUMNS: AiTableColumn[] = [
  { key: "customer_name", label: "לקוח" },
  { key: "last_activity_at", label: "פעילות אחרונה", type: "date" },
  { key: "days_since_activity", label: "ימים בלי פעילות", type: "integer" },
  { key: "salesperson", label: "מנהל תיק" },
  { key: "last_invoice_date", label: "חשבונית אחרונה", type: "date" },
  { key: "invoice_count", label: "חשבוניות", type: "integer" },
  { key: "customer_code", label: "קוד לקוח", type: "id" },
];
export const inactiveTitle = (days: number) => `לקוחות בלי פעילות ${days} יום`;

/** A grouped team plan per salesperson over a date range only (no other filter): the board answers it. */
export function boardRangeFromPlan(plan: unknown, scope: "personal" | "team", now: Date = new Date()): { from: string; to: string } | null {
  if (scope !== "team" || !plan || typeof plan !== "object") return null;
  const value = plan as Partial<SalesAnalyticsPlan>;
  if (value.dataset !== "sales_activity" || !value.measures || !Array.isArray(value.groupBy) || value.groupBy.length !== 1 || value.groupBy[0] !== "salesperson") return null;
  const filters = value.filters ?? [];
  if (filters.some((filter) => filter.column !== "event_at")) return null;
  const day = (filter: { value?: unknown } | undefined) => (typeof filter?.value === "string" && /^\d{4}-\d{2}-\d{2}/.test(filter.value) ? filter.value.slice(0, 10) : null);
  const from = day(filters.find((filter) => filter.op === "gte" || filter.op === "gt"));
  const to = day(filters.find((filter) => filter.op === "lte" || filter.op === "lt")) ?? israelDate(now);
  return from && from <= to ? { from, to } : null;
}

const LABELS: Record<string, { label: string; type?: "number" | "date"; width?: number }> = {
  event_at: { label: "תאריך", type: "date" },
  event_type: { label: "סוג פעילות", width: 12 },
  customer_name: { label: "לקוח", width: 26 },
  customer_code: { label: "קוד לקוח", width: 12 },
  status: { label: "מצב", width: 12 },
  raw_note: { label: "הערות", width: 60 },
  ai_summary: { label: "סיכום", width: 48 },
  ai_next_action: { label: "צעד הבא", width: 36 },
  next_action_date: { label: "מועד חזרה", type: "date" },
  salesperson: { label: "רושם", width: 16 },
  estimated_revenue: { label: "הכנסה משוערת", type: "number" },
  actual_revenue: { label: "הכנסה בפועל", type: "number" },
  currency: { label: "מטבע", width: 8 },
  customer_group: { label: "קבוצת לקוח", width: 16 },
  area: { label: "אזור", width: 12 },
  account_manager: { label: "מנהל תיק", width: 16 },
  dormancy_bucket: { label: "רדימות", width: 12 },
  coverage_scope: { label: "היקף כיסוי", width: 14 },
  is_complete_contact_history: { label: "היסטוריית קשר מלאה", width: 12 },
  updated_at: { label: "עודכן", type: "date" },
  id: { label: "מזהה רשומה", width: 12 },
};
const EVENT_LABELS: Record<string, string> = { meeting: "פגישה", call: "שיחה", lead: "ליד", sale: "מכירה", follow_up: "פולואפ", email: "מייל" };
const STATUS_LABELS: Record<string, string> = { new: "חדש", open: "פתוח", follow_up: "צריך לחזור", won: "נסגר", lost: "לא נסגר", done: "בוצע" };

/** A row listing (columns, no measures/grouping) becomes a table. */
export function isSalesListingPlan(plan: unknown): plan is SalesAnalyticsPlan {
  if (!plan || typeof plan !== "object") return false;
  const value = plan as Partial<SalesAnalyticsPlan>;
  return value.dataset === "sales_activity" && Array.isArray(value.columns) && value.columns.length > 0 && !value.measures && !value.groupBy;
}

/** A grouped count ("per salesperson", "per customer", "per type"): also a table (rows = groups, a count column). */
export function isSalesGroupedPlan(plan: unknown): plan is SalesAnalyticsPlan {
  if (!plan || typeof plan !== "object") return false;
  const value = plan as Partial<SalesAnalyticsPlan>;
  return value.dataset === "sales_activity" && Array.isArray(value.groupBy) && value.groupBy.length > 0 && Array.isArray(value.measures) && value.measures.length > 0 && !value.columns;
}

export type SalesPlanTableSpec = Extract<SalesActivityTableSpec, { v: 1 }>;

export function buildSalesActivitySpec(plan: unknown, scope: "personal" | "team"): SalesPlanTableSpec | null {
  if (!isSalesListingPlan(plan) && !isSalesGroupedPlan(plan)) return null;
  const validated = validateSalesAnalyticsPlan(plan);
  return { v: 1, plan: { ...validated, limit: SALES_TABLE_ROW_LIMIT }, scope };
}

export function parseStoredSalesSpec(value: Record<string, unknown>): SalesActivityTableSpec {
  if (value.v === 3) {
    const inactive = value.inactive as { days?: unknown } | null;
    if ((value.scope !== "personal" && value.scope !== "team") || !inactive || !Number.isInteger(inactive.days) || Number(inactive.days) < 1 || Number(inactive.days) > 730) throw new Error("AI_TABLE_SPEC_INVALID");
    return { v: 3, inactive: { days: clampInactiveDays(inactive.days) }, scope: value.scope };
  }
  if (value.v === 2) {
    const board = value.board as { from?: unknown; to?: unknown } | null;
    const iso = /^\d{4}-\d{2}-\d{2}$/;
    if (value.scope !== "team" || !board || typeof board.from !== "string" || typeof board.to !== "string" || !iso.test(board.from) || !iso.test(board.to) || board.from > board.to) throw new Error("AI_TABLE_SPEC_INVALID");
    return { v: 2, board: { from: board.from, to: board.to }, scope: "team" };
  }
  if (value.v !== 1 || (value.scope !== "personal" && value.scope !== "team") || !(isSalesListingPlan(value.plan) || isSalesGroupedPlan(value.plan))) throw new Error("AI_TABLE_SPEC_INVALID");
  return { v: 1, plan: { ...validateSalesAnalyticsPlan(value.plan), limit: SALES_TABLE_ROW_LIMIT }, scope: value.scope };
}

export type SalesActivityTableResult = { spec: SalesActivityTableSpec; scope: "personal" | "team"; rows: Array<Record<string, unknown>>; truncated: boolean; freshness?: string | null };

/**
 * Re-runs the spec for this viewer. Team scope only while the viewer still holds team access; a board spec (team
 * only) is refused without it (AI_TABLE_FORBIDDEN), never downgraded to another person's numbers.
 */
export async function runSalesActivityTable(
  spec: SalesActivityTableSpec,
  viewer: { id: string; canViewTeam: boolean },
  signal?: AbortSignal,
  deps: InactiveDeps = {},
): Promise<SalesActivityTableResult> {
  if (spec.v === 3) {
    // A manager who lost the team view gets their own customers, never the team's.
    const scope = spec.scope === "team" && viewer.canViewTeam ? "team" : "personal";
    const result = await fetchInactiveCustomersForViewer({ id: viewer.id, scope }, spec.inactive.days, signal, deps);
    return { spec, scope, rows: result.rows, truncated: result.truncated, freshness: result.freshness };
  }
  if (spec.v === 2) {
    if (!viewer.canViewTeam) throw new Error("AI_TABLE_FORBIDDEN");
    const board = await fetchSalesBoardRows(viewer.id, spec.board);
    return { spec, scope: "team", rows: board.rows, truncated: !board.complete };
  }
  const scope = spec.scope === "team" && viewer.canViewTeam ? "team" : "personal";
  const result = await runSalesAnalyticsQuery(spec.plan, { id: viewer.id, scope }, signal);
  return fromQueryResult(spec, scope, result);
}

export function fromQueryResult(spec: SalesActivityTableSpec, scope: "personal" | "team", result: SalesQueryResult): SalesActivityTableResult {
  const rows = (Array.isArray(result.rows) ? result.rows : []).filter((row): row is Record<string, unknown> => Boolean(row && typeof row === "object"));
  return { spec, scope, rows, truncated: Boolean(result.outputTruncated || result.sourceTruncated) };
}

export function salesActivityColumns(spec: SalesActivityTableSpec): AiTableColumn[] {
  if (spec.v === 2) return BOARD_COLUMNS;
  if (spec.v === 3) return INACTIVE_COLUMNS;
  const ops: Record<string, string> = { count: "פעילויות", sum: "סה״כ", avg: "ממוצע", min: "מינימום", max: "מקסימום" };
  // A field without a Hebrew label is not shown (never an English header).
  const known = (key: string) => Boolean(LABELS[key]);
  if (spec.plan.measures?.length) {
    return [
      ...(spec.plan.groupBy ?? []).filter(known).map((key) => ({ key, label: key === "salesperson" ? "נציג" : LABELS[key].label })),
      ...spec.plan.measures.map((measure, index) => ({
        key: `m${index}`,
        label: measure.column && LABELS[measure.column] ? `${ops[measure.op] ?? ""} ${LABELS[measure.column].label}`.trim() : ops[measure.op] ?? "מספר",
        type: measure.op === "count" ? ("integer" as const) : ("decimal" as const),
        ...(measure.op === "count" || measure.op === "sum" ? { sum: true } : {}),
      })),
    ];
  }
  return (spec.plan.columns ?? []).filter(known).map((key) => {
    const config = LABELS[key];
    return { key, label: config.label, ...(config.type ? { type: config.type } : {}) };
  });
}

function cell(key: string, value: unknown): AiTableCell {
  if (value === null || value === undefined || value === "") return null;
  if (key === "event_type" && typeof value === "string") return EVENT_LABELS[value] ?? value;
  if (key === "status" && typeof value === "string") return STATUS_LABELS[value] ?? value;
  if (typeof value === "boolean") return value ? "כן" : "לא";
  if (typeof value === "number") return value;
  return String(value);
}

function tableRows(result: SalesActivityTableResult) {
  const keys = salesActivityColumns(result.spec).map((column) => column.key);
  return result.rows.map((row) => Object.fromEntries(keys.map((key) => [key, cell(key, row[key])])));
}

/** Totals over all rows for the sum columns (the board's סה״כ row). */
function tableTotals(columns: AiTableColumn[], rows: Array<Record<string, AiTableCell>>) {
  const totals: Record<string, AiTableCell> = {};
  for (const column of columns) {
    if (!column.sum) continue;
    totals[column.key] = Math.round(rows.reduce((sum, row) => sum + (typeof row[column.key] === "number" ? (row[column.key] as number) : 0), 0) * 100) / 100;
  }
  return Object.keys(totals).length ? totals : null;
}

function describeFilters(plan: SalesAnalyticsPlan) {
  return (plan.filters ?? []).flatMap((filter) => {
    const label = LABELS[filter.column]?.label ?? filter.column;
    const value = filter.value === undefined ? "" : String(filter.value).slice(0, 60);
    const op = { eq: "=", neq: "≠", gt: ">", gte: "מ-", lt: "<", lte: "עד", contains: "מכיל", is_null: "ריק" }[filter.op];
    return [`${label} ${op} ${value}`.trim()];
  }).join("; ");
}

export function salesActivitySheets(result: SalesActivityTableResult): XlsxSheet[] {
  if (result.spec.v === 3) {
    return [{
      name: inactiveTitle(result.spec.inactive.days).slice(0, 31),
      note: [
        `${result.scope === "team" ? "לקוחות BINA של הצוות" : "הלקוחות שלך"} שאין להם פעילות מכירה מתועדת בגסטליט ב-${result.spec.inactive.days} הימים האחרונים; קודם מי שאין לו פעילות בכלל, אחר כך הוותיקים ביותר.`,
        "היסטוריית קשר מ-BINA אינה מחוברת; היעדר רישום אינו הוכחה שלא היה קשר.",
        result.truncated ? "הרשימה חלקית; צמצמו לפי מנהל תיק לקבלת הכול." : "",
      ].filter(Boolean).join(" "),
      columns: INACTIVE_COLUMNS.map((column): XlsxColumn => ({ key: column.key, label: column.label, ...(column.type ? { type: column.type } : {}), ...(column.key === "customer_name" ? { width: 28 } : {}) })),
      rows: tableRows(result),
    }];
  }
  if (result.spec.v === 2) {
    const { from, to } = result.spec.board;
    return [{
      // §3.7: row 1 is the header (no note row); the period is in the sheet name and the filename.
      name: `לפי נציג ${displayDate(from)}–${displayDate(to)}`.slice(0, 31),
      columns: BOARD_COLUMNS.map((column): XlsxColumn => ({ key: column.key, label: column.label, ...(column.type ? { type: column.type } : {}), ...(column.sum ? { sum: true } : {}) })),
      rows: tableRows(result),
    }];
  }
  const filters = describeFilters(result.spec.plan);
  const grouped = Boolean(result.spec.plan.measures?.length);
  return [{
    name: grouped ? "סיכום פעילויות" : "פעילויות",
    note: [
      `פעילויות מכירה שנרשמו בגסטליט (${result.scope === "team" ? "כל הצוות לפי ההרשאה" : "הפעילויות שלך"}).`,
      filters ? `סינון: ${filters}.` : "",
      "היסטוריית קשר מ-BINA אינה מחוברת; היעדר רישום אינו הוכחה שלא היה קשר.",
      result.truncated ? `הרשימה מוגבלת ל-${SALES_TABLE_ROW_LIMIT} שורות; צמצמו לקוח או תקופה לקבלת הכול.` : "",
    ].filter(Boolean).join(" "),
    columns: salesActivityColumns(result.spec).map((column): XlsxColumn => ({ key: column.key, label: column.label, ...(column.type ? { type: column.type } : {}), ...(column.sum ? { sum: true } : {}), ...(LABELS[column.key]?.width ? { width: LABELS[column.key].width } : {}) })),
    rows: tableRows(result),
  }];
}

/**
 * The sales AI file in the §3.7 contract: the sheet(s), then "פרטים" (title, range, filters, generated at/by, source,
 * BINA freshness, row count, caveats). A sheet note moves to the caveats so row 1 is always the header.
 */
export function salesActivityWorkbook(result: SalesActivityTableResult, meta: { generatedBy?: string | null; freshness?: string | null; now?: Date } = {}): XlsxWorkbookSpec {
  const sheets = salesActivitySheets(result);
  const caveats = sheets.flatMap((sheet) => (sheet.note ? [sheet.note] : []));
  const spec = result.spec;
  const range = spec.v === 2 ? `${displayDate(spec.board.from)}–${displayDate(spec.board.to)}` : null;
  const filters = spec.v === 1 ? describeFilters(spec.plan) : "";
  return {
    sheets: sheets.map((sheet) => ({ name: sheet.name, columns: sheet.columns, rows: sheet.rows })),
    details: {
      title: spec.v === 3 ? inactiveTitle(spec.inactive.days) : spec.v === 2 ? "פעילות מכירה לפי נציג" : spec.plan.measures?.length ? "סיכום פעילויות מכירה" : "פעילויות מכירה",
      range,
      filters: [
        ...(filters ? [["סינון", filters] as [string, string]] : []),
        ...(spec.v === 3 ? [["בלי פעילות מתועדת", `${spec.inactive.days} הימים האחרונים`] as [string, string]] : []),
        ["היקף", result.scope === "team" ? "כל הצוות" : spec.v === 3 ? "הלקוחות שלך" : "הפעילויות שלך"],
      ],
      generatedAt: meta.now ?? new Date(),
      generatedBy: meta.generatedBy ?? null,
      source: "יומן מכירות (גסטליט) · BINA",
      freshness: meta.freshness ?? result.freshness ?? null,
      rowCount: result.rows.length,
      caveats: caveats.length ? caveats : ["פעילות מכירה שנרשמה בגסטליט בלבד; היסטוריית קשר מ-BINA אינה מחוברת."],
    },
  };
}

export function salesActivityArtifact(result: SalesActivityTableResult, saved: { id: string; expiresAt?: string }, downloadBase = "/api/sales/ai/tables"): AiTableArtifact {
  const rows = tableRows(result);
  const columns = salesActivityColumns(result.spec);
  const spec = result.spec;
  const title = spec.v === 3
    ? inactiveTitle(spec.inactive.days)
    : spec.v === 2
    ? `פעילות לפי נציג · ${displayDate(spec.board.from)}–${displayDate(spec.board.to)}`
    : (() => {
        const customer = (spec.plan.filters ?? []).find((filter) => filter.column === "customer_name" && filter.op !== "is_null")?.value;
        return `${spec.plan.measures?.length ? "סיכום פעילויות" : "פעילויות שנרשמו"}${customer ? ` · ${String(customer).slice(0, 60)}` : ""}`;
      })();
  return {
    id: saved.id,
    kind: spec.v === 3 ? "sales_inactive" : "sales_activity",
    title,
    columns,
    previewRows: rows.slice(0, AI_TABLE_PREVIEW_ROWS),
    totalRows: rows.length,
    totals: tableTotals(columns, rows),
    truncated: result.truncated,
    ...(result.truncated ? { note: spec.v === 3 ? "הרשימה חלקית." : `מוצגות עד ${SALES_TABLE_ROW_LIMIT} שורות.` } : {}),
    downloadUrl: `${downloadBase}/${saved.id}?format=xlsx`,
    ...(saved.expiresAt ? { expiresAt: saved.expiresAt } : {}),
  };
}
