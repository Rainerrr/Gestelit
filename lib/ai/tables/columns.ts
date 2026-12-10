import type { XlsxColumn, XlsxSheet } from "@/lib/export/xlsx";
import type { AiTableCell, AiTableColumn, AiTableColumnType } from "@/lib/ai/tables/types";

/**
 * Columns for AI tables (admin spec §4.6, §3.7): Hebrew labels, xlsx types and enum translations for the fields
 * the tools return, plus a generic inference so ANY list a tool gathers becomes a table with a finance-grade
 * Excel. Internal columns (ids, hashes, sync stamps, scores) are dropped. Client-safe: no server imports.
 */

/** `currency`: the column is always in this currency whatever the row's own currency (landed cost is in ₪). */
type FieldDef = { label: string; type?: AiTableColumnType; sum?: boolean; labels?: Record<string, string>; currency?: string };

export const ENUM_LABELS: Record<string, Record<string, string>> = {
  kind: { customer_invoice: "חשבונית לקוח", supplier_invoice: "חשבונית ספק", debt: "חוב ספק" },
  finance_direction: { receivable: "לקבל", payable: "לשלם" },
  party_type: { customer: "לקוח", supplier: "ספק" },
  paid_status: { paid: "שולם", open: "פתוח", open_inferred: "פתוח (הערכה)", overdue: "באיחור", unknown: "לא ידוע" },
  balance_confidence: { exact: "מדויק", inferred: "הערכה", missing_data: "חסר" },
  link_status: { not_imported: "לא שוחרר", linked: "שוחרר", quantity_mismatch: "פער כמות", at_risk: "בסיכון" },
  flow_type: { purchase_request: "בקשת רכש", goods_receipt: "תעודת קליטה" },
  delivery_state: { returned_or_received: "התקבלה", sent_open: "נשלחה, פתוחה", draft_or_unknown: "טיוטה / לא ידוע" },
  supplier_role: { raw_material: "ספק חומר גלם", subcontractor: "קבלן משנה", import_forwarder: "שילוח ויבוא", other: "אחר", unassigned: "לא מסווג" },
  material_state: { short_or_unknown: "לא מאושר במלאי", purchase_requested: "הוזמן ברכש", ready: "מוכן" },
  event_type: { meeting: "פגישה", call: "שיחה", lead: "ליד", sale: "מכירה", follow_up: "פולואפ", email: "מייל" },
  status: { new: "חדש", open: "פתוח", follow_up: "צריך לחזור", won: "נסגר", lost: "לא נסגר", done: "בוצע", known: "ידועה", solved: "טופלה", approved: "אושר", estimated: "הערכה", final: "סופי", draft: "טיוטה", closed: "סגור", cancelled: "בוטל" },
  prepare: { prepare: "להכין", skip_sent: "נשלחה", skip_cancelled: "בוטלה", skip_closed: "סגורה" },
  type: { malfunction: "תקלה", general: "כללי", scrap: "פסולים" },
};

/** Known fields: label, xlsx type, whether the totals row sums it. Unknown fields fall back to inference. */
export const FIELD_DEFS: Record<string, FieldDef> = {
  // identity
  work_order_id: { label: "פק״ע", type: "id" },
  related_work_order_id: { label: "פק״ע", type: "id" },
  job_number: { label: "עבודה", type: "id" },
  gestelit_job_number: { label: "עבודה בגסטליט", type: "id" },
  document_no: { label: "מס׳ מסמך", type: "id" },
  invoice_no: { label: "מס׳ חשבונית", type: "id" },
  delivery_no: { label: "מס׳ תעודה", type: "id" },
  related_delivery_no: { label: "מס׳ תעודה", type: "id" },
  item_code: { label: "קוד פריט", type: "id" },
  supplier_code: { label: "קוד ספק", type: "id" },
  customer_code: { label: "קוד לקוח", type: "id" },
  party_code: { label: "קוד", type: "id" },
  worker_code: { label: "קוד עובד", type: "id" },
  reference: { label: "תיק", type: "id" },
  customer_order_ref: { label: "הזמנת לקוח", type: "id" },
  // names
  customer_name: { label: "לקוח" },
  supplier_name: { label: "ספק" },
  party_name: { label: "שם" },
  party_type: { label: "צד", labels: ENUM_LABELS.party_type },
  finance_direction: { label: "כיוון", labels: ENUM_LABELS.finance_direction },
  worker_name: { label: "עובד" },
  station_name: { label: "תחנה" },
  current_station: { label: "תחנה נוכחית" },
  next_station: { label: "תחנה הבאה" },
  current_station_label: { label: "תחנה נוכחית" },
  next_station_label: { label: "תחנה הבאה" },
  title: { label: "תיאור" },
  item_name: { label: "פריט" },
  salesperson: { label: "איש מכירות" },
  account_manager: { label: "מנהל תיק" },
  paper_type: { label: "סוג נייר" },
  reason: { label: "סיבה" },
  carrier: { label: "מוביל" },
  tracking_no: { label: "מס׳ משלוח", type: "id" },
  description: { label: "תיאור" },
  // dates
  due_at: { label: "תאריך אספקה", type: "date" },
  due_date: { label: "תאריך אספקה", type: "date" },
  received_at: { label: "התקבלה", type: "date" },
  created_at: { label: "נוצר", type: "date" },
  document_at: { label: "תאריך מסמך", type: "date" },
  invoice_at: { label: "תאריך חשבונית", type: "date" },
  delivery_at: { label: "תאריך משלוח", type: "date" },
  sent_at: { label: "נשלחה", type: "date" },
  oldest_due_at: { label: "פירעון ותיק", type: "date" },
  work_date: { label: "תאריך", type: "date" },
  event_at: { label: "תאריך", type: "date" },
  next_action_date: { label: "מועד חזרה", type: "date" },
  first_invoice_date: { label: "חשבונית ראשונה", type: "date" },
  last_invoice_date: { label: "חשבונית אחרונה", type: "date" },
  latest_at: { label: "תאריך מחיר אחרון", type: "date" },
  period_from: { label: "מתאריך", type: "date" },
  period_to: { label: "עד תאריך", type: "date" },
  started_at: { label: "התחלה", type: "datetime" },
  ended_at: { label: "סיום", type: "datetime" },
  clock_in_at: { label: "כניסה", type: "datetime" },
  clock_out_at: { label: "יציאה", type: "datetime" },
  last_report_at: { label: "דיווח אחרון", type: "datetime" },
  // statuses
  status_text: { label: "סטטוס BINA" },
  status: { label: "מצב", labels: ENUM_LABELS.status },
  kind: { label: "סוג", labels: ENUM_LABELS.kind },
  type: { label: "סוג", labels: ENUM_LABELS.type },
  paid_status: { label: "תשלום", labels: ENUM_LABELS.paid_status },
  balance_confidence: { label: "ודאות", labels: ENUM_LABELS.balance_confidence },
  link_status: { label: "שחרור", labels: ENUM_LABELS.link_status },
  flow_type: { label: "סוג מסמך", labels: ENUM_LABELS.flow_type },
  delivery_state: { label: "מצב משלוח", labels: ENUM_LABELS.delivery_state },
  material_state: { label: "חומר", labels: ENUM_LABELS.material_state },
  supplier_role: { label: "סיווג ספק", labels: ENUM_LABELS.supplier_role },
  event_type: { label: "סוג פעילות", labels: ENUM_LABELS.event_type },
  aging_bucket: { label: "גיל חוב" },
  currency: { label: "מטבע" },
  unit: { label: "יחידה" },
  period: { label: "תקופה" },
  year: { label: "שנה", type: "id" },
  quarter: { label: "רבעון" },
  family: { label: "משפחה" },
  finish: { label: "גימור" },
  size: { label: "גודל/עובי" },
  supplier: { label: "ספק" },
  // money
  total_amount: { label: "סכום", type: "money", sum: true },
  open_amount: { label: "יתרה פתוחה", type: "money", sum: true },
  open_balance: { label: "יתרה פתוחה", type: "money", sum: true },
  overdue_balance: { label: "באיחור", type: "money", sum: true },
  subtotal: { label: "לפני מע״מ", type: "money", sum: true },
  vat: { label: "מע״מ", type: "money", sum: true },
  line_amount: { label: "סכום", type: "money", sum: true },
  amount: { label: "סכום", type: "money", sum: true },
  unit_price: { label: "מחיר יחידה", type: "unit_price" },
  estimated_revenue: { label: "הכנסה משוערת", type: "money", sum: true },
  actual_revenue: { label: "הכנסה בפועל", type: "money", sum: true },
  labour_cost: { label: "עלות עבודה", type: "money", sum: true },
  total_ils: { label: "עלות כוללת (₪)", type: "money", sum: true, currency: "ILS" },
  per_ton_ils: { label: "עלות לטון (₪)", type: "money", currency: "ILS" },
  avg_price: { label: "מחיר ממוצע משוקלל", type: "unit_price" },
  latest_price: { label: "מחיר אחרון", type: "unit_price" },
  weighted_unit_price: { label: "מחיר ממוצע משוקלל", type: "unit_price" },
  min_unit_price: { label: "מחיר מינימלי", type: "unit_price" },
  max_unit_price: { label: "מחיר מקסימלי", type: "unit_price" },
  change_pct: { label: "שינוי", type: "percent" },
  // quantities
  bina_quantity: { label: "כמות BINA", type: "integer" },
  quantity: { label: "כמות", type: "decimal" },
  remaining_quantity: { label: "כמות פתוחה", type: "decimal" },
  planned: { label: "יעד", type: "integer" },
  planned_quantity: { label: "יעד", type: "integer" },
  gestelit_planned_quantity: { label: "יעד בגסטליט", type: "integer" },
  gestelit_completed_good: { label: "תקינות בגסטליט", type: "integer" },
  good: { label: "תקינות", type: "integer", sum: true },
  good_units: { label: "תקינות", type: "integer", sum: true },
  scrap: { label: "פסולים", type: "integer", sum: true },
  scrap_units: { label: "פסולים", type: "integer", sum: true },
  open_items: { label: "פריטים פתוחים", type: "integer", sum: true },
  overdue_days: { label: "ימי איחור", type: "integer" },
  days_late: { label: "ימי איחור", type: "integer" },
  count: { label: "מספר", type: "integer", sum: true },
  invoice_count: { label: "חשבוניות", type: "integer", sum: true },
  line_count: { label: "שורות", type: "integer", sum: true },
  lines: { label: "שורות", type: "integer", sum: true },
  invoices: { label: "חשבוניות", type: "integer" },
  supplier_count: { label: "ספקים", type: "integer" },
  unknown_quantity_lines: { label: "שורות בלי כמות", type: "integer", sum: true },
  activities: { label: "פעילויות", type: "integer", sum: true },
  sessions: { label: "משמרות", type: "integer", sum: true },
  session_count: { label: "משמרות", type: "integer", sum: true },
  total_tons: { label: "טונות", type: "decimal", sum: true },
  completion_percent: { label: "השלמה", type: "percent" },
  scrap_pct: { label: "פסולים %", type: "percent" },
  pct_of_rated: { label: "מהתקן", type: "percent" },
  // hours (decimal hours)
  gross_hours: { label: "ברוטו (ש׳)", type: "hours", sum: true },
  net_hours: { label: "נטו (ש׳)", type: "hours", sum: true },
  production_hours: { label: "ייצור (ש׳)", type: "hours", sum: true },
  setup_hours: { label: "הכנה (ש׳)", type: "hours", sum: true },
  stoppage_hours: { label: "השבתה (ש׳)", type: "hours", sum: true },
  idle_hours: { label: "לא מנוצל (ש׳)", type: "hours", sum: true },
  deviation_hours: { label: "חריגה (ש׳)", type: "hours" },
  downtime_minutes: { label: "השבתה (דק׳)", type: "integer", sum: true },
  // material readiness (mart_bina_material_readiness)
  required_item_count: { label: "פריטים נדרשים", type: "integer" },
  ready_item_count: { label: "פריטים מוכנים", type: "integer" },
  purchase_requested_item_count: { label: "בבקשת רכש", type: "integer" },
  short_or_unknown_item_count: { label: "חסרים / לא ידוע", type: "integer" },
  required_quantity: { label: "כמות נדרשת", type: "decimal" },
  matched_stock_quantity: { label: "במלאי", type: "decimal" },
  open_purchase_quantity: { label: "ברכש פתוח", type: "decimal" },
  trust_note: { label: "הערה" },
  prepare: { label: "הכנה", labels: ENUM_LABELS.prepare },
  // sales inactivity
  last_activity_at: { label: "פעילות אחרונה", type: "date" },
  days_since_activity: { label: "ימים בלי פעילות", type: "integer" },
  activity_count: { label: "פעילויות", type: "integer" },
  invoice_revenue: { label: "מכירות (₪)", type: "money", currency: "ILS" },
  customer_group: { label: "קבוצת לקוח" },
};

/** Fields that never become a column: internal keys, hashes, scores, sync stamps. */
// Business numbers that end in "_id" (work_order_id = the PKA) stay; database keys go.
const INTERNAL = /(^id$|^(?:bina|gestelit_job|job|job_item|worker|station|session|status_event|user|sales_user|supplier_role|file|risk)_id$|hash|^synced_at$|^last_synced_at$|^updated_at$|risk_score|_confidence$|^confidence$|date_quality|currency_group|^ref$|^is_test|_slugs?$|coverage_scope|document_type_label|^status_code$|^gestelit_item_count$|^bina_production_row_count$|^gestelit_due_date$|^source_table$|^work_year$|_count_raw$)/;

const looksDate = (value: unknown) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}(?:$|T|\s)/.test(value);

/**
 * The Hebrew label of a known field, or null. An unknown key never becomes an English header (§1.9 kill list,
 * §3.7 enums): callers drop it instead (or a kind gives it a label).
 */
export function fieldLabel(key: string): string | null {
  return FIELD_DEFS[key]?.label ?? null;
}

/** A header a reader may see: Hebrew, no snake_case / raw English words (Latin brand words such as BINA are fine). */
export const isReadableHeader = (label: string) => /[\u0590-\u05FF]/.test(label) && !/_/.test(label) && !/\b[a-z]{3,}\b/.test(label);

/** Flatten one level of nested objects ({ estimated: { total_ils } } → estimated.total_ils), drop arrays. */
export function flattenRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      for (const [inner, innerValue] of Object.entries(value as Record<string, unknown>)) {
        if (innerValue === null || ["string", "number", "boolean"].includes(typeof innerValue)) out[`${key}.${inner}`] = innerValue;
      }
    } else if (!Array.isArray(value)) out[key] = value;
  }
  return out;
}

const NESTED_PREFIX: Record<string, string> = { estimated: "הערכה", final: "סופי" };

/** The Hebrew label of a (possibly nested "estimated.total_ils") key, or null when any part is unknown. */
function knownLabel(key: string, labels: Record<string, Partial<AiTableColumn>>): string | null {
  if (labels[key]?.label) return labels[key].label!;
  if (!key.includes(".")) return fieldLabel(key);
  const [head, tail] = key.split(".", 2);
  const inner = fieldLabel(tail);
  return NESTED_PREFIX[head] && inner ? `${NESTED_PREFIX[head]} · ${inner}` : null;
}

/**
 * Columns inferred from rows: known fields keep their definitions; unknown numeric → decimal, ISO → date.
 * A key with no Hebrew label (FIELD_DEFS or the kind's `labels`) is dropped, never shown as an English header.
 */
export function inferColumns(rows: Array<Record<string, unknown>>, preferred: string[] = [], labels: Record<string, Partial<AiTableColumn>> = {}): AiTableColumn[] {
  const keys: string[] = [];
  for (const row of rows.slice(0, 50)) for (const key of Object.keys(row)) if (!keys.includes(key)) keys.push(key);
  const visible = keys.filter((key) =>
    !INTERNAL.test(key.split(".").at(-1) ?? key)
    && knownLabel(key, labels) !== null
    && rows.some((row) => row[key] !== null && row[key] !== undefined && row[key] !== ""));
  const ordered = [...preferred.filter((key) => visible.includes(key)), ...visible.filter((key) => !preferred.includes(key))].slice(0, 16);
  return ordered.map((key) => {
    const tail = key.includes(".") ? key.split(".", 2)[1] : key;
    const def = FIELD_DEFS[tail];
    const label = knownLabel(key, labels)!;
    const sample = rows.find((row) => row[key] !== null && row[key] !== undefined)?.[key];
    const type: AiTableColumnType = def?.type ?? (typeof sample === "number" ? "decimal" : looksDate(sample) ? "date" : "text");
    return { key, label, type, ...(def?.sum ? { sum: true } : {}), ...(def?.currency ? { currency: def.currency, fixedCurrency: true } : {}) };
  });
}

/** Raw English enum words a tool may return in any status-like field: a reader never sees them (§3.7). */
const COMMON_ENUMS: Record<string, string> = { ...ENUM_LABELS.status, short_or_unknown: "לא מאושר במלאי", purchase_requested: "הוזמן ברכש", ready: "מוכן", unknown: "לא ידוע", pending: "ממתין", active: "פעיל", inactive: "לא פעיל" };

/** A cell for the browser and Excel: enums translated, booleans in words, unknown stays null (never 0). */
export function normalizeCell(key: string, value: unknown): AiTableCell {
  if (value === null || value === undefined || value === "") return null;
  const tail = key.split(".").at(-1) ?? key;
  const labels = FIELD_DEFS[tail]?.labels ?? ENUM_LABELS[tail];
  if (typeof value === "string" && labels?.[value]) return labels[value];
  if (typeof value === "string" && /^[a-z]+(?:_[a-z]+)*$/.test(value) && COMMON_ENUMS[value]) return COMMON_ENUMS[value];
  if (typeof value === "boolean") return value ? "כן" : "לא";
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  // A BINA stage by its name only: "3 . גרפיקה" → "גרפיקה" (same as display.binaStatus on the screens).
  if (typeof value === "string" && tail === "status_text") return value.replace(/^\s*\d+\s*\.\s*/, "").slice(0, 500);
  if (typeof value === "string") return value.slice(0, 500);
  return String(value).slice(0, 500);
}

export function projectRows(rows: Array<Record<string, unknown>>, columns: AiTableColumn[]): Array<Record<string, AiTableCell>> {
  return rows.map((row) => Object.fromEntries(columns.map((column) => [column.key, normalizeCell(column.key, row[column.key])])));
}

const NUMERIC = new Set<AiTableColumnType>(["integer", "decimal", "money", "unit_price", "percent", "hours", "number"]);
export const isNumericType = (type?: AiTableColumnType) => Boolean(type && NUMERIC.has(type));

/** The single currency of a table, or null when rows mix currencies (R7: then money is never summed). */
export function singleCurrency(rows: Array<Record<string, unknown>>, key = "currency"): string | null | "mixed" {
  const values = new Set(rows.map((row) => row[key]).filter((value) => value !== null && value !== undefined && value !== ""));
  if (values.size === 0) return null;
  if (values.size > 1) return "mixed";
  const only = String([...values][0]);
  return only === "₪" || only === "ש״ח" || only === "שקל" || /^(ILS|NIS)$/i.test(only) ? "ILS" : only;
}

/**
 * Totals over ALL rows for `sum` columns (R7): money only when the table has one currency, quantities only when
 * one unit. Returns null when nothing is summable. Rounded to 2 decimals (money exact to the agora).
 */
export function computeTotals(rows: Array<Record<string, AiTableCell>>, columns: AiTableColumn[], options: { currency?: string | null | "mixed"; unit?: string | null | "mixed" } = {}): Record<string, AiTableCell> | null {
  const totals: Record<string, AiTableCell> = {};
  let any = false;
  for (const column of columns) {
    if (!column.sum || !isNumericType(column.type)) continue;
    if ((column.type === "money" || column.type === "unit_price") && options.currency === "mixed" && !column.fixedCurrency) continue;
    if ((column.type === "decimal" || column.type === "number") && column.key === "quantity" && options.unit === "mixed") continue;
    let sum = 0;
    let seen = false;
    for (const row of rows) {
      const value = row[column.key];
      if (typeof value === "number" && Number.isFinite(value)) {
        sum += value;
        seen = true;
      }
    }
    if (!seen) continue;
    totals[column.key] = Math.round(sum * 100) / 100;
    any = true;
  }
  return any ? totals : null;
}

/**
 * Table columns → xlsx columns (same types; money gets the table currency; sums follow R7). In a mixed-currency
 * table with a currency column, each money cell takes its row's currency and the totals come one row per currency
 * (xlsx `currencyKey`), so shekels are never added to dollars; without a currency column money is not totalled.
 * A year is a plain number (General format: "2026", never "2,026").
 */
export function toXlsxColumns(columns: AiTableColumn[], options: { currency?: string | null | "mixed"; unit?: string | null | "mixed" } = {}): XlsxColumn[] {
  const currencyKey = columns.some((column) => column.key === "currency") ? "currency" : null;
  return columns.map((column) => {
    const money = column.type === "money" || column.type === "unit_price";
    // A column with its own currency (landed cost in ₪) never follows the rows' currency.
    const mixedMoney = money && options.currency === "mixed" && !column.fixedCurrency;
    const perRow = mixedMoney && currencyKey !== null;
    const mixedUnit = column.key === "quantity" && options.unit === "mixed";
    const type = column.key === "year" ? undefined : mixedMoney && !perRow ? "decimal" : column.type;
    return {
      key: column.key,
      label: column.derived ? `${column.label} *` : column.label,
      ...(type ? { type } : {}),
      ...(money && !mixedMoney ? { currency: column.currency ?? (options.currency && options.currency !== "mixed" ? options.currency : "ILS") } : {}),
      ...(perRow ? { currencyKey: currencyKey! } : {}),
      ...(column.sum && isNumericType(column.type) && (!mixedMoney || (perRow && column.type === "money")) && !mixedUnit ? { sum: true } : {}),
    };
  });
}

/** A detail sheet named "פירוט" from table columns and rows. */
export function detailSheet(name: string, columns: AiTableColumn[], rows: Array<Record<string, AiTableCell>>, options: { currency?: string | null | "mixed"; unit?: string | null | "mixed" } = {}): XlsxSheet {
  return { name, columns: toXlsxColumns(columns, options), rows };
}
