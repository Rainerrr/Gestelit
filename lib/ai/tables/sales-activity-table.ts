import type { XlsxColumn, XlsxSheet } from "@/lib/export/xlsx";
import { validateSalesAnalyticsPlan, type SalesAnalyticsPlan } from "@/lib/ai/query/plan";
import { runSalesAnalyticsQuery, type SalesQueryResult } from "@/lib/ai/query/sales-execute";
import { AI_TABLE_PREVIEW_ROWS, type AiTableArtifact, type AiTableCell, type AiTableColumn } from "@/lib/ai/tables/types";

/**
 * Sales activity table (A5): when the sales chat lists recorded activity rows
 * ("מה רשמתי מול X בחודש Y"), the validated query plan is stored as the spec
 * (kind sales_activity). The download re-runs it with the signed-in user's id
 * and the scope the user holds NOW (a demoted manager falls back to personal).
 */
export const SALES_TABLE_ROW_LIMIT = 200; // the RPC's own maximum
export type SalesActivityTableSpec = { v: 1; plan: SalesAnalyticsPlan; scope: "personal" | "team" };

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

/** A row listing (columns, no measures/grouping) is the only plan shape that becomes a table. */
export function isSalesListingPlan(plan: unknown): plan is SalesAnalyticsPlan {
  if (!plan || typeof plan !== "object") return false;
  const value = plan as Partial<SalesAnalyticsPlan>;
  return value.dataset === "sales_activity" && Array.isArray(value.columns) && value.columns.length > 0 && !value.measures && !value.groupBy;
}

export function buildSalesActivitySpec(plan: unknown, scope: "personal" | "team"): SalesActivityTableSpec | null {
  if (!isSalesListingPlan(plan)) return null;
  const validated = validateSalesAnalyticsPlan(plan);
  return { v: 1, plan: { ...validated, limit: SALES_TABLE_ROW_LIMIT }, scope };
}

export function parseStoredSalesSpec(value: Record<string, unknown>): SalesActivityTableSpec {
  if (value.v !== 1 || (value.scope !== "personal" && value.scope !== "team") || !isSalesListingPlan(value.plan)) throw new Error("AI_TABLE_SPEC_INVALID");
  return { v: 1, plan: { ...validateSalesAnalyticsPlan(value.plan), limit: SALES_TABLE_ROW_LIMIT }, scope: value.scope };
}

export type SalesActivityTableResult = { spec: SalesActivityTableSpec; scope: "personal" | "team"; rows: Array<Record<string, unknown>>; truncated: boolean };

/** Re-runs the spec for this viewer. Team scope only while the viewer still holds team access. */
export async function runSalesActivityTable(
  spec: SalesActivityTableSpec,
  viewer: { id: string; canViewTeam: boolean },
  signal?: AbortSignal,
): Promise<SalesActivityTableResult> {
  const scope = spec.scope === "team" && viewer.canViewTeam ? "team" : "personal";
  const result = await runSalesAnalyticsQuery(spec.plan, { id: viewer.id, scope }, signal);
  return fromQueryResult(spec, scope, result);
}

export function fromQueryResult(spec: SalesActivityTableSpec, scope: "personal" | "team", result: SalesQueryResult): SalesActivityTableResult {
  const rows = (Array.isArray(result.rows) ? result.rows : []).filter((row): row is Record<string, unknown> => Boolean(row && typeof row === "object"));
  return { spec, scope, rows, truncated: Boolean(result.outputTruncated || result.sourceTruncated) };
}

export function salesActivityColumns(spec: SalesActivityTableSpec): AiTableColumn[] {
  return (spec.plan.columns ?? []).map((key) => {
    const config = LABELS[key] ?? { label: key };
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
  const keys = result.spec.plan.columns ?? [];
  return result.rows.map((row) => Object.fromEntries(keys.map((key) => [key, cell(key, row[key])])));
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
  const filters = describeFilters(result.spec.plan);
  return [{
    name: "פעילויות",
    note: [
      `פעילויות מכירה שנרשמו בגסטליט (${result.scope === "team" ? "כל הצוות לפי ההרשאה" : "הפעילויות שלך"}).`,
      filters ? `סינון: ${filters}.` : "",
      "היסטוריית קשר מ-BINA אינה מחוברת; היעדר רישום אינו הוכחה שלא היה קשר.",
      result.truncated ? `הרשימה מוגבלת ל-${SALES_TABLE_ROW_LIMIT} שורות; צמצמו לקוח או תקופה לקבלת הכול.` : "",
    ].filter(Boolean).join(" "),
    columns: salesActivityColumns(result.spec).map((column): XlsxColumn => ({ key: column.key, label: column.label, ...(column.type ? { type: column.type } : {}), ...(LABELS[column.key]?.width ? { width: LABELS[column.key].width } : {}) })),
    rows: tableRows(result),
  }];
}

export function salesActivityArtifact(result: SalesActivityTableResult, saved: { id: string; expiresAt?: string }, downloadBase = "/api/sales/ai/tables"): AiTableArtifact {
  const rows = tableRows(result);
  const customer = (result.spec.plan.filters ?? []).find((filter) => filter.column === "customer_name" && filter.op !== "is_null")?.value;
  return {
    id: saved.id,
    title: `פעילויות שנרשמו${customer ? ` · ${String(customer).slice(0, 60)}` : ""}`,
    columns: salesActivityColumns(result.spec),
    previewRows: rows.slice(0, AI_TABLE_PREVIEW_ROWS),
    totalRows: rows.length,
    truncated: result.truncated,
    ...(result.truncated ? { note: `מוצגות עד ${SALES_TABLE_ROW_LIMIT} שורות.` } : {}),
    downloadUrl: `${downloadBase}/${saved.id}?format=xlsx`,
    ...(saved.expiresAt ? { expiresAt: saved.expiresAt } : {}),
  };
}
