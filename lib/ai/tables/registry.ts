import type { XlsxDetails, XlsxSheet, XlsxWorkbookSpec } from "@/lib/export/xlsx";
import type { PortalRole } from "@/lib/auth/portal-policy";
import { canUseAiTool } from "@/lib/auth/portal-policy";
import { CUSTOMER_DEBT_CAVEAT_HE } from "@/lib/ai/finance-caveats";
import { aiSourceLabel } from "@/lib/ai/source-labels";
import {
  ENUM_LABELS,
  FIELD_DEFS,
  computeTotals,
  detailSheet,
  fieldLabel,
  flattenRow,
  inferColumns,
  projectRows,
  singleCurrency,
  toXlsxColumns,
} from "@/lib/ai/tables/columns";
import { AI_TABLE_MAX_ROWS, AI_TABLE_PREVIEW_ROWS, type AiTableArtifact, type AiTableCell, type AiTableColumn } from "@/lib/ai/tables/types";
import { date as displayDate } from "@/lib/format/display";

/**
 * The generic result-table channel (admin spec §4.6). Any list a tool gathers maps to a TableKind; the server saves
 * the closed spec { kind, tool, args } (never rows, never model text), sends the rows to the browser only, and the
 * download / "פתיחה כטבלה" re-run the same tool for the same signed-in owner, role-checked again. Columns, Hebrew
 * labels, totals (R7-safe), follow-ups and summary sheets come from the kind's definition.
 */

export type TableKind =
  | "purchase_lines" | "purchase_summary" | "jobs" | "work_orders_risk" | "release_candidates" | "sessions"
  | "floor_reports" | "open_debts" | "debt_aging" | "sales_invoices" | "sales_activity" | "deliveries" | "supplier_summary"
  | "landed_costs" | "labour_day" | "labour_job_cost" | "analytics" | "sales_periods" | "job_time"
  | "weekly_incoming" | "weekly_compare" | "material_readiness" | "sales_inactive";

export const TABLE_SPEC_VERSION = 2;
/**
 * `more`: further calls of the same tool merged into this one table (e.g. readiness read job by job): the download
 * re-runs each and dedupes the rows, so one question gets one table.
 */
export type GenericTableSpec = { v: 2; table: TableKind; tool: string; args: Record<string, unknown>; more?: Array<Record<string, unknown>> };

type Row = Record<string, unknown>;
type KindDef = {
  title: (args: Record<string, unknown>, tool: string) => string;
  /**
   * How directly a table of this kind answers a question (one table per answer, §4.5): 3 = built for one question
   * (this week's incoming jobs, inactive customers, a period comparison), 2 = a list of the asked thing (default),
   * 1 = a broad candidate list, 0 = a generic result.
   */
  rank?: number;
  /** Rows of the tool result (before flattening). */
  rows: (data: unknown) => Row[];
  /** Preferred column order (keys after flattening); other non-internal fields follow, max 16 columns. */
  columns?: string[];
  /** Column overrides for keys the generic dictionary does not know. */
  labels?: Record<string, Partial<AiTableColumn>>;
  /** Only the `columns` list becomes columns (no inferred extras such as internal codes or English enums). */
  strict?: boolean;
  /** Columns hidden when every row holds the same value (e.g. "סוג" in a customers-only list). */
  hideWhenConstant?: string[];
  /** Columns that never total, even when the generic dictionary sums them (§1.9: no mixed-unit sums). */
  noTotals?: string[];
  followups: (args: Record<string, unknown>) => string[];
  /** Extra summary sheets ("סיכום לפי …"), placed after the detail sheet. */
  summaries?: (rows: Array<Record<string, AiTableCell>>, columns: AiTableColumn[]) => XlsxSheet[];
  caveat?: (rows: Row[]) => string | null;
  /** Labels that depend on the request or the rows (e.g. "לקוח" on a customers-only debt list). */
  labelsFor?: (args: Record<string, unknown>, rows: Row[]) => Record<string, Partial<AiTableColumn>>;
  /**
   * What the dock shows when it differs from the file's detail rows (e.g. debt by age: the buckets on screen, the
   * invoices in the file and on the table page). Totals are over the shown rows.
   */
  display?: (args: Record<string, unknown>, rows: Array<Record<string, AiTableCell>>, currency: string | null | "mixed") => { columns: AiTableColumn[]; rows: Array<Record<string, AiTableCell>> } | null;
  /** Attach even for 1–4 rows (a comparison is a table however short, §4.6 inline mini-table). */
  alwaysAttach?: boolean;
};

const asRows = (value: unknown): Row[] => (Array.isArray(value) ? value.filter((row): row is Row => Boolean(row && typeof row === "object" && !Array.isArray(row))) : []);
/** rows from: an array, `{ rows }`, or a named list (`{ suppliers }`). */
const pick = (...keys: string[]) => (data: unknown): Row[] => {
  if (Array.isArray(data)) return asRows(data);
  if (!data || typeof data !== "object") return [];
  for (const key of ["rows", ...keys]) {
    const value = (data as Record<string, unknown>)[key];
    if (Array.isArray(value)) return asRows(value);
  }
  return [];
};
const str = (args: Record<string, unknown>, key: string) => (typeof args[key] === "string" ? (args[key] as string).trim() : "");
/** "1.12.2026" (display.ts): the one date format of titles, filenames and the פרטים sheet (§1.8, §3.7). */
export const dayText = (iso: string) => (/^\d{4}-\d{2}-\d{2}/.test(iso) ? displayDate(iso.slice(0, 10)) : iso);
/** "1.12.2026–10.12.2026" of the args' range, or "" (no range asked). */
export const rangeText = (args: Record<string, unknown>) => {
  const from = str(args, "from") || str(args, "date_from");
  const to = str(args, "to") || str(args, "date_to");
  return from || to ? [from, to].filter(Boolean).map(dayText).join("–") : "";
};
const span = (args: Record<string, unknown>) => (rangeText(args) ? ` · ${rangeText(args)}` : "");
const searchPart = (args: Record<string, unknown>) => (str(args, "search") ? ` · ${str(args, "search").slice(0, 40)}` : "");

/** Groups rows and sums numeric keys: the "סיכום לפי …" sheets. */
export function summarize(rows: Array<Record<string, AiTableCell>>, byFields: Array<{ key: string; label: string }>, sums: Array<{ key: string; label: string; type: AiTableColumn["type"]; total?: false }>, name: string, options: { count?: string; order?: string[] } = {}): XlsxSheet {
  // A group-by field that is empty in every row (e.g. no currency on the rows) is not a column.
  const nonEmpty = byFields.filter((field) => rows.some((row) => row[field.key] !== null && row[field.key] !== undefined && row[field.key] !== ""));
  const by = nonEmpty.length ? nonEmpty : byFields.slice(0, 1);
  const groups = new Map<string, Record<string, AiTableCell>>();
  for (const row of rows) {
    const id = JSON.stringify(by.map((field) => row[field.key] ?? null));
    const group: Record<string, AiTableCell> = groups.get(id) ?? Object.fromEntries([...by.map((field) => [field.key, row[field.key] ?? null]), ...sums.map((field) => [field.key, null]), ["__count", 0]]);
    groups.set(id, group);
    group.__count = Number(group.__count) + 1;
    for (const field of sums) {
      const value = row[field.key];
      if (typeof value === "number") group[field.key] = Math.round(((Number(group[field.key]) || 0) + value) * 100) / 100;
    }
  }
  let list = [...groups.values()];
  if (options.order) list = list.sort((a, b) => options.order!.indexOf(String(a[by[0].key])) - options.order!.indexOf(String(b[by[0].key])));
  else if (sums[0]) list = list.sort((a, b) => (Number(b[sums[0].key]) || 0) - (Number(a[sums[0].key]) || 0));
  const currency = singleCurrency(rows);
  const columns: AiTableColumn[] = [
    ...by.map((field) => ({ key: field.key, label: field.label, type: "text" as const })),
    ...(options.count ? [{ key: "__count", label: options.count, type: "integer" as const, sum: true }] : []),
    // `total: false` = summed per group but not across groups (units of different products, §1.9).
    ...sums.map((field) => ({ key: field.key, label: field.label, type: field.type, sum: field.total !== false })),
  ];
  return { name, columns: toXlsxColumns(columns, { currency }), rows: list };
}

/** Rows sorted by a date key, oldest first, blanks last (the preview's and the file's order are the same). */
const byDate = (key: string, rows: Row[]) => [...rows].sort((a, b) => {
  const va = typeof a[key] === "string" ? String(a[key]) : "";
  const vb = typeof b[key] === "string" ? String(b[key]) : "";
  if (!va || !vb) return va === vb ? 0 : va ? -1 : 1;
  return va.localeCompare(vb);
});

/** query_analytics: "פק״עות לפי לקוח" from the plan's dataset and grouping, never a bare "תוצאות". */
const ANALYTICS_DATASET_TITLES: Record<string, string> = { work_orders: "פק״עות", purchasing: "רכש", deliveries: "תעודות משלוח", finance: "חשבוניות ותנועות" };
const ANALYTICS_TOOL_TITLES: Record<string, string> = {
  get_open_purchase_requests: "בקשות רכש פתוחות",
  search_purchase_lines: "שורות רכש",
  get_material_blockers: "חסמי חומר לפי פק״ע",
};
export function analyticsTitle(tool: string, args: Record<string, unknown>) {
  if (ANALYTICS_TOOL_TITLES[tool]) return ANALYTICS_TOOL_TITLES[tool] + searchPart(args);
  const plan = (args.plan && typeof args.plan === "object" ? args.plan : args) as { dataset?: unknown; groupBy?: unknown };
  const base = ANALYTICS_DATASET_TITLES[String(plan.dataset ?? "")] ?? "נתונים";
  const groups = Array.isArray(plan.groupBy) ? plan.groupBy.flatMap((key) => (fieldLabel(String(key)) ? [fieldLabel(String(key))!] : [])) : [];
  return groups.length ? `${base} לפי ${groups.join(" ו")}` : base;
}

const AGING_ORDER = ["שוטף", "1-30", "31-60", "61-90", "90+"];
/** Bucket names as the screen writes them ("1–30", en dash). */
const AGING_LABEL: Record<string, string> = { "שוטף": "שוטף", "1-30": "1–30", "31-60": "31–60", "61-90": "61–90", "90+": "90+" };

/** Debt by age (B7): one row per bucket (× currency when mixed), in bucket order, from the invoice rows. */
export function agingBuckets(rows: Array<Record<string, AiTableCell>>, currency: string | null | "mixed") {
  const groups = new Map<string, Record<string, AiTableCell>>();
  for (const row of rows) {
    const raw = String(row.aging_bucket ?? "").replace("–", "-");
    if (!AGING_ORDER.includes(raw)) continue;
    const money = currency === "mixed" ? String(row.currency ?? "ILS") : null;
    const id = `${raw}|${money ?? ""}`;
    const group = groups.get(id) ?? { aging_bucket: AGING_LABEL[raw], ...(money ? { currency: money } : {}), invoice_count: 0, open_amount: null };
    group.invoice_count = Number(group.invoice_count) + 1;
    if (typeof row.open_amount === "number") group.open_amount = Math.round(((Number(group.open_amount) || 0) + row.open_amount) * 100) / 100;
    groups.set(id, group);
  }
  const order = (value: AiTableCell) => AGING_ORDER.indexOf(Object.keys(AGING_LABEL).find((key) => AGING_LABEL[key] === value) ?? "");
  const list = [...groups.values()].sort((a, b) => order(a.aging_bucket) - order(b.aging_bucket) || String(a.currency ?? "").localeCompare(String(b.currency ?? "")));
  const columns: AiTableColumn[] = [
    { key: "aging_bucket", label: "גיל חוב", type: "text" },
    ...(currency === "mixed" ? [{ key: "currency", label: "מטבע", type: "text" as const }] : []),
    { key: "invoice_count", label: "חשבוניות", type: "integer", sum: true },
    { key: "open_amount", label: "יתרה פתוחה", type: "money", sum: true },
  ];
  return { columns, rows: list };
}

/** Board-shaped sales activity per rep (§6.10, A4): the same columns as the /sales/team row. */
const SALES_BOARD_LABELS: Record<string, Partial<AiTableColumn>> = {
  activities: { label: "פעילויות", type: "integer", sum: true },
  call: { label: "שיחות", type: "integer", sum: true },
  meeting: { label: "פגישות", type: "integer", sum: true },
  email: { label: "מיילים", type: "integer", sum: true },
  meeting_set: { label: "פגישות שנקבעו", type: "integer", sum: true },
  quote_sent: { label: "הצעות", type: "integer", sum: true },
  won: { label: "נסגרו", type: "integer", sum: true },
  lost: { label: "לא נסגרו", type: "integer", sum: true },
  win_rate: { label: "אחוז זכייה", type: "percent" },
  invoiced_amount: { label: "חשבוניות (₪)", type: "money", sum: true },
  invoice_count: { label: "מס׳ חשבוניות", type: "integer", sum: true },
  overdue: { label: "חזרות באיחור", type: "integer", sum: true },
  count: { label: "פעילויות", type: "integer", sum: true },
  raw_note: { label: "הערות" },
};
export const SALES_BOARD_COLUMNS = ["salesperson", "activities", "call", "meeting", "email", "meeting_set", "quote_sent", "won", "lost", "win_rate", "invoiced_amount", "invoice_count", "overdue"];

const KINDS: Record<TableKind, KindDef> = {
  purchase_lines: { title: () => "רכש", rows: pick("lines"), followups: () => [] },
  purchase_summary: {
    title: (args) => `רכש לפי פריט${span(args)}${searchPart(args)}`,
    rows: pick("items", "supplierRows"),
    columns: ["item_code", "item_name", "paper_type", "year", "supplier_name", "unit", "currency", "invoice_count", "line_count", "quantity", "line_amount", "unit_price"],
    labels: { invoice_count: { label: "חשבוניות", type: "integer", sum: true }, line_count: { label: "שורות", type: "integer", sum: true }, supplier_count: { label: "ספקים", type: "integer" }, year: { label: "שנה", type: "text" } },
    followups: (args) => [str(args, "search") ? `כל הרכש של "${str(args, "search")}" לפי ספק + אקסל` : "השוואת מחיר יחידה לפי ספק ברבעון", "אותה טבלה מול 2025"],
  },
  supplier_summary: {
    title: (args) => `הוצאה לפי ספק${span(args)}${searchPart(args)}`,
    rows: pick("suppliers"),
    // Spend: one row per supplier, one money column per currency (get_procurement_analysis merges them), so the
    // amount sits next to the supplier and every total is in one currency. Balances: get_supplier_summary rows.
    columns: ["supplier_name", "supplier_role", "origin", "amount_ils", "amount_usd", "amount_eur", "amount_gbp", "amount_unknown", "invoice_count", "line_count", "supplier_code", "currency", "line_amount", "open_balance", "overdue_balance"],
    labels: {
      invoice_count: { label: "חשבוניות", type: "integer", sum: true }, line_count: { label: "שורות", type: "integer", sum: true },
      amount_ils: { label: "סכום (₪)", type: "money", currency: "ILS", sum: true },
      amount_usd: { label: "סכום ($)", type: "money", currency: "USD", sum: true },
      amount_eur: { label: "סכום (€)", type: "money", currency: "EUR", sum: true },
      amount_gbp: { label: "סכום (£)", type: "money", currency: "GBP", sum: true },
      amount_unknown: { label: "סכום (ללא מטבע)", type: "decimal", sum: false },
      origin: { label: "מקור" },
    },
    followups: () => ["ספקים שהמחיר שלהם עלה ברבעון", "רק ספקי חומר גלם"],
  },
  jobs: {
    title: (args) => (args.only_late === true ? "עבודות באיחור" : "עבודות פתוחות") + searchPart(args),
    rows: pick(),
    columns: ["job_number", "customer_name", "due_date", "due_state", "current_station", "route_position", "next_station", "good", "planned", "scrap", "completion_percent", "active_sessions", "days_late"],
    labels: { due_state: { label: "מצב" }, route_position: { label: "מסלול" }, active_sessions: { label: "במשמרת", type: "integer" }, good: { label: "תקינות", type: "integer" }, scrap: { label: "פסולים", type: "integer" } },
    noTotals: ["good", "scrap", "planned"],
    followups: () => ["למה הן באיחור ואיפה תקועות", "עבודות להיום בלי משמרת", "זמן ברוטו מול נטו לפי עבודה החודש"],
  },
  work_orders_risk: {
    title: (args) => `פק״עות בסיכון${searchPart(args)}`,
    rows: pick(),
    columns: ["work_order_id", "customer_name", "title", "due_at", "status_text", "link_status", "bina_quantity", "gestelit_job_number", "gestelit_planned_quantity", "gestelit_completed_good"],
    strict: true,
    followups: () => ["מה חוסם את הפק״עות האלה", "מה חסר לשחרור"],
  },
  release_candidates: {
    // The release screen's "ממתינות" with its own ready / missing-setup split (release_state), never a third wording.
    title: () => "ממתינות לשחרור",
    rank: 1,
    rows: (data) => byDate("due_at", pick()(data)),
    columns: ["work_order_id", "customer_name", "title", "release_state", "due_at", "status_text", "bina_quantity", "customer_order_ref", "received_at"],
    labels: { release_state: { label: "מצב לשחרור" } },
    // Only what a release decision reads: no internal codes, counts or the BINA creation stamp (§3.7 enums).
    strict: true,
    followups: () => ["מה חוסם את הפק״עות שלא מוכנות", "רק מה שהתקבל השבוע"],
  },
  // "מה נכנס השבוע ומה להכין": the week's incoming jobs with their material readiness, in one table.
  weekly_incoming: {
    title: (args) => `עבודות שנכנסו השבוע${typeof args.start === "string" && /^\d{4}-\d{2}-\d{2}$/.test(args.start) ? ` · מ-${dayText(args.start)}` : ""}`,
    rank: 3,
    rows: (data) => pick("incomingRows")(data),
    columns: ["work_order_id", "customer_name", "title", "due_at", "prepare", "material_state", "status_text", "bina_quantity", "received_at"],
    strict: true,
    alwaysAttach: true,
    followups: () => ["מה חסר בחומרים לעבודות להכנה", "השבוע מול שבוע שעבר"],
  },
  // "השבוע מול שבוע שעבר": built from two weekly_incoming reads (compareWeeks), never from one tool result.
  weekly_compare: { title: () => "השוואת שבועות", rank: 3, rows: () => [], followups: () => ["מה נכנס השבוע ומה להכין"] },
  material_readiness: {
    title: (args) => (typeof args.work_order_id === "number" ? `מוכנות חומר · פק״ע ${args.work_order_id}` : "מוכנות חומר לפי פק״ע"),
    rank: 1,
    rows: pick(),
    columns: ["work_order_id", "material_state", "short_or_unknown_item_count", "purchase_requested_item_count", "ready_item_count", "required_item_count", "required_quantity", "matched_stock_quantity", "open_purchase_quantity"],
    strict: true,
    followups: () => ["מה חוסם את הפק״עות שלא מוכנות"],
  },
  // "לקוחות BINA בלי פעילות 60 יום": the customers WITHOUT recorded activity in the window (never the inverse).
  sales_inactive: {
    title: (args) => `לקוחות BINA בלי פעילות ${Number(args.days) > 0 ? Math.floor(Number(args.days)) : 60} יום`,
    rank: 3,
    rows: pick(),
    columns: ["customer_name", "last_activity_at", "days_since_activity", "salesperson", "last_invoice_date", "invoice_count", "customer_code"],
    labels: { salesperson: { label: "מנהל תיק" }, last_invoice_date: { label: "חשבונית אחרונה", type: "date" }, invoice_count: { label: "חשבוניות", type: "integer" } },
    strict: true,
    alwaysAttach: true,
    followups: () => ["למי לחזור היום", "טבלת פעילות לפי איש מכירות + אקסל"],
  },
  sessions: {
    title: (args) => `משמרות${span(args)}${searchPart(args)}`,
    rows: pick(),
    columns: ["started_at", "ended_at", "job_number", "station_name", "worker_name", "gross_hours", "net_hours", "setup_hours", "stoppage_hours", "good", "scrap", "scrap_pct", "closed_note"],
    labels: { closed_note: { label: "הערה" } },
    noTotals: ["good", "scrap"],
    followups: () => ["פסולים לפי תחנה החודש", "רק משמרות שנסגרו אוטומטית"],
    summaries: (rows) => [summarize(rows, [{ key: "station_name", label: "תחנה" }], [
      { key: "gross_hours", label: "ברוטו (ש׳)", type: "hours" }, { key: "net_hours", label: "נטו (ש׳)", type: "hours" },
      { key: "good", label: "תקינות", type: "integer", total: false }, { key: "scrap", label: "פסולים", type: "integer", total: false },
    ], "סיכום לפי תחנה", { count: "משמרות" })],
  },
  job_time: {
    title: (args) => `זמן ברוטו מול נטו לפי עבודה${span(args)}`,
    rows: pick(),
    columns: ["job_number", "station_list", "sessions", "gross_hours", "net_hours", "net_share", "setup_hours", "stoppage_hours", "good", "scrap", "last_report_at"],
    labels: { station_list: { label: "תחנות" }, net_share: { label: "נטו מתוך ברוטו", type: "percent" }, last_report_at: { label: "משמרת אחרונה", type: "date" } },
    strict: true,
    noTotals: ["good", "scrap"],
    followups: () => ["משמרות שנסגרו אוטומטית החודש", "זמן השבתה לפי תחנה"],
  },
  floor_reports: {
    title: (args) => (args.view === "scrap" ? "פסולים לפי תחנה" : "דיווחי רצפה") + span(args),
    rows: pick(),
    columns: ["created_at", "report_type", "station_name", "reason", "report_status", "open_minutes", "downtime_minutes", "reporter", "job_number", "description", "sessions", "good", "scrap", "scrap_pct"],
    labels: { report_type: { label: "סוג" }, report_status: { label: "מצב" }, open_minutes: { label: "פתוחה (דק׳)", type: "integer" }, reporter: { label: "מדווח" }, created_at: { label: "נפתח", type: "datetime" } },
    followups: () => ["תקלות שחזרו השבוע באותה תחנה", "זמן השבתה לפי תחנה"],
    summaries: (rows) => (rows.some((row) => row.reason !== undefined) ? [summarize(rows, [{ key: "station_name", label: "תחנה" }, { key: "reason", label: "סיבה" }], [{ key: "downtime_minutes", label: "השבתה (דק׳)", type: "integer" }], "סיכום לפי תחנה וסיבה", { count: "דיווחים" })] : []),
  },
  open_debts: {
    title: (args) => (args.view === "aging" ? (args.party_type === "supplier" ? "חוב לספקים לפי גיל חוב" : "חוב לקוחות לפי גיל חוב") : args.overdue_only === true && args.party_type === "customer" ? "רשימה לגבייה" : args.overdue_only === true ? "חשבוניות שעברו פירעון" : args.party_type === "supplier" ? "חובות לספקים" : args.party_type === "customer" ? "חשבוניות לקוח פתוחות" : "חשבוניות פתוחות") + searchPart(args),
    // Who to collect from first: customers by their oldest due date (most days late), then by what they owe; each
    // customer's invoices stay together, oldest due first. Buckets as the screen writes them ("1–30", en dash).
    rows: (data) => {
      const rows = pick()(data).map((row) => (typeof row.aging_bucket === "string" && AGING_LABEL[row.aging_bucket] ? { ...row, aging_bucket: AGING_LABEL[row.aging_bucket] } : row));
      const party = (row: Row) => String(row.party_name ?? "");
      const bucketRank = (row: Row) => AGING_ORDER.indexOf(String(row.aging_bucket ?? "").replace("–", "-"));
      const late = new Map<string, { days: number; bucket: number; due: string; owed: number }>();
      for (const row of rows) {
        const current = late.get(party(row)) ?? { days: -1, bucket: -1, due: "9999", owed: 0 };
        const due = String(row.due_at ?? "9999");
        late.set(party(row), {
          days: Math.max(current.days, Number(row.overdue_days) || 0),
          bucket: Math.max(current.bucket, bucketRank(row)),
          due: due < current.due ? due : current.due,
          owed: current.owed + (Number(row.open_amount) || 0),
        });
      }
      const of = (row: Row) => late.get(party(row))!;
      return rows.sort((a, b) =>
        of(b).days - of(a).days
        || of(b).bucket - of(a).bucket
        || of(a).due.localeCompare(of(b).due)
        || of(b).owed - of(a).owed
        || party(a).localeCompare(party(b), "he")
        || String(a.due_at ?? "").localeCompare(String(b.due_at ?? "")));
    },
    // What a collection call needs first: who, how much is open, how late; the invoice's own total comes last.
    columns: ["party_name", "open_amount", "overdue_days", "due_at", "document_no", "kind", "document_at", "aging_bucket", "currency", "paid_status", "salesperson", "related_work_order_id", "total_amount"],
    labels: { party_name: { label: "לקוח / ספק" }, due_at: { label: "תאריך פירעון" } },
    labelsFor: (args, rows): Record<string, Partial<AiTableColumn>> => {
      const kinds = new Set(rows.map((row) => row.kind));
      const customers = args.party_type === "customer" || (kinds.size === 1 && kinds.has("customer_invoice"));
      const suppliers = args.party_type === "supplier" || (rows.length > 0 && !kinds.has("customer_invoice"));
      return customers ? { party_name: { label: "לקוח" } } : suppliers ? { party_name: { label: "ספק" } } : {};
    },
    display: (args, rows, currency) => (args.view === "aging" ? agingBuckets(rows, currency) : null),
    strict: true,
    hideWhenConstant: ["kind", "currency", "paid_status"],
    followups: (args) => (args.overdue_only === true ? ["חוב לקוחות לפי גיל חוב", "כל החשבוניות הפתוחות"] : ["רשימה לגבייה לפי לקוח (הערכה)", "חוב לקוחות לפי גיל חוב", "רק מה שעבר פירעון"]),
    summaries: (rows, columns) => {
      // The party column's own label ("לקוח" on a customers-only list, "ספק", or "לקוח / ספק").
      const party = columns.find((column) => column.key === "party_name")?.label ?? "לקוח / ספק";
      return [
        summarize(rows, [{ key: "party_name", label: party }, { key: "currency", label: "מטבע" }], [{ key: "open_amount", label: "יתרה פתוחה", type: "money" }], party === "ספק" ? "סיכום לפי ספק" : "סיכום לפי לקוח", { count: "חשבוניות" }),
        summarize(rows, [{ key: "aging_bucket", label: "גיל חוב" }, { key: "currency", label: "מטבע" }], [{ key: "open_amount", label: "יתרה פתוחה", type: "money" }], "סיכום לפי גיל חוב", { count: "חשבוניות", order: AGING_ORDER.map((key) => AGING_LABEL[key]) }),
      ];
    },
    caveat: (rows) => (rows.some((row) => row.kind === "customer_invoice") ? `חוב לקוחות: ${CUSTOMER_DEBT_CAVEAT_HE}.` : null),
  },
  debt_aging: {
    title: (args) => `יתרות ספקים${searchPart(args)}`,
    rows: pick(),
    columns: ["supplier_name", "supplier_code", "currency", "open_balance", "overdue_balance", "oldest_due_at", "open_items"],
    followups: () => ["רק ספקים עם יתרה באיחור"],
  },
  sales_invoices: {
    title: (args) => `חשבוניות מכירה${searchPart(args)}`,
    rows: pick(),
    columns: ["invoice_no", "customer_name", "invoice_at", "due_at", "subtotal", "vat", "total_amount", "salesperson", "work_order_id", "delivery_no"],
    followups: () => ["מכירות החודש מול חודש שעבר", "מכירות לפי לקוח"],
    summaries: (rows) => [summarize(rows, [{ key: "customer_name", label: "לקוח" }], [{ key: "total_amount", label: "סכום", type: "money" }], "סיכום לפי לקוח", { count: "חשבוניות" })],
  },
  sales_activity: {
    rank: 2,
    title: (args) => (args.mode === "list" ? "פעילויות מכירה" : args.mode === "by_customer" ? "פעילות מכירה לפי לקוח" : "פעילות מכירה לפי איש מכירות") + span(args),
    rows: pick(),
    columns: [...SALES_BOARD_COLUMNS, "customer_name", "event_type", "count", "event_at", "status", "raw_note", "next_action_date", "customer_code", "account_manager"],
    labels: SALES_BOARD_LABELS,
    followups: () => ["למי לחזור היום", "לקוחות BINA בלי פעילות 60 יום"],
    // Counted rows (the board per rep, a grouped count) are their own summary; a list gets one per salesperson.
    summaries: (rows) => (rows.some((row) => typeof row.count === "number" || typeof row.activities === "number") ? [] : [summarize(rows, [{ key: "salesperson", label: "איש מכירות" }], [], "סיכום לפי איש מכירות", { count: "פעילויות" })]),
  },
  deliveries: {
    title: (args) => `תעודות משלוח${searchPart(args)}`,
    rows: pick(),
    columns: ["delivery_no", "customer_name", "delivery_at", "sent_at", "delivery_state", "carrier", "tracking_no", "work_order_id", "invoice_no"],
    followups: () => ["רק משלוחים פתוחים"],
  },
  landed_costs: {
    title: (args) => `תיקי יבוא${searchPart(args)}`,
    // A file still at "הערכה" has no actual amounts: its "final" only carries the estimate forward, so the final
    // columns read "—" (never an estimate dressed as a confirmed final cost, in the dock or the file).
    rows: (data) => pick("files")(data).map((row) => (row.status === "estimated" ? { ...row, final: { per_ton_ils: null, total_ils: null } } : row)),
    // Landed cost is in ₪ (the *_ils fields); the goods' own currency is a separate column.
    columns: ["reference", "supplier_name", "paper_type", "total_tons", "estimated.per_ton_ils", "final.per_ton_ils", "estimated.total_ils", "final.total_ils", "status", "currency"],
    labels: { currency: { label: "מטבע הסחורה" } },
    strict: true,
    // Import files are compared side by side (per-ton estimate vs final): a table however few the files.
    alwaysAttach: true,
    followups: () => ["תיקי יבוא מול רכש מקומי השנה", "השוואת עלות לטון בין התיקים"],
  },
  labour_day: {
    title: (args) => `נוכחות ושעות${span(args)}`,
    rows: pick(),
    columns: ["work_date", "weekday", "worker_name", "worker_code", "clock_in_at", "clock_out_at", "gross_hours", "net_hours", "setup_hours", "stoppage_hours", "deviation_hours", "flag"],
    labels: { flag: { label: "לבדיקה" }, weekday: { label: "יום", type: "text" } },
    // The 400px dock: who and which day in one cell (two days of one worker stay apart), the flag, net and gross.
    // Rows arrive flagged first from the tool. The file keeps every column.
    display: (_args, rows) => ({
      columns: [
        { key: "worker_day", label: "עובד · יום", type: "text" },
        { key: "flag", label: "לבדיקה", type: "text" },
        { key: "net_hours", label: "נטו", type: "hours", sum: true },
        { key: "gross_hours", label: "ברוטו", type: "hours", sum: true },
      ],
      rows: rows.map((row) => ({ ...row, worker_day: [row.worker_name, row.weekday].filter(Boolean).join(" · ") })),
    }),
    followups: () => ["מי חרג השבוע", "שעות נטו לפי עובד החודש"],
    summaries: (rows) => [summarize(rows, [{ key: "worker_name", label: "עובד" }], [{ key: "gross_hours", label: "ברוטו (ש׳)", type: "hours" }, { key: "net_hours", label: "נטו (ש׳)", type: "hours" }], "סיכום לפי עובד", { count: "ימים" })],
  },
  labour_job_cost: {
    title: (args) => (args.view === "worker_rated" ? "תפוקה מול תקן" : "עלות עבודה לפי פק״ע") + span(args),
    rows: pick(),
    columns: ["job_number", "customer_name", "worker_name", "worker_code", "station_name", "workers", "sessions", "gross_hours", "production_hours", "setup_hours", "stoppage_hours", "good", "scrap", "labour_cost", "uncosted_hours", "units_per_hour", "rated_units_per_hour", "pct_of_rated", "flag"],
    labels: { workers: { label: "עובדים", type: "integer" }, uncosted_hours: { label: "ללא תעריף (ש׳)", type: "hours" }, units_per_hour: { label: "יח׳ לשעה", type: "decimal" }, rated_units_per_hour: { label: "תקן לשעה", type: "decimal" }, flag: { label: "הערה" } },
    noTotals: ["good", "scrap"],
    // תפוקה מול תקן in the dock: the asked column (% of the standard) next to the worker and station, lowest first
    // (the tool sorts); hours and units stay in the file.
    display: (args, rows) => (args.view === "worker_rated" ? {
      columns: [
        { key: "worker_name", label: "עובד", type: "text" },
        { key: "station_name", label: "תחנה", type: "text" },
        { key: "pct_of_rated", label: "% מהתקן", type: "percent" },
        { key: "flag", label: "הערה", type: "text" },
      ],
      rows,
    } : null),
    followups: () => ["עובדים מתחת ל-80% מהתקן", "עלות עבודה לפי פק״ע מול כמות"],
  },
  analytics: { title: (args, tool) => analyticsTitle(tool, args), rank: 0, rows: pick(), followups: () => [] },
  sales_periods: {
    rank: 3,
    title: (args) => `מכירות${args.compare === "previous_year" ? " מול אשתקד" : " מול התקופה הקודמת"}`,
    rows: pick(),
    columns: ["period", "invoice_count", "subtotal", "total_amount", "change_pct"],
    labels: { subtotal: { label: "לפני מע״מ", type: "money" }, total_amount: { label: "כולל מע״מ", type: "money" }, invoice_count: { label: "חשבוניות", type: "integer" }, change_pct: { label: "שינוי מול הקודמת", type: "percent" } },
    strict: true,
    // Two periods never add up.
    noTotals: ["invoice_count", "subtotal", "total_amount"],
    alwaysAttach: true,
    followups: () => ["מכירות לפי לקוח החודש", "אותה השוואה מול השנה שעברה"],
    summaries: () => [],
  },
};

/** Which kind a tool's rows become. Tools not listed fall back to "analytics" when they return a list. */
export function kindForTool(tool: string, args: Record<string, unknown> = {}): TableKind | null {
  switch (tool) {
    case "build_purchase_table": return null; // has its own spec (purchase-table.ts)
    case "get_gestelit_manufacturing_overview": return "jobs";
    case "get_production_table": return args.view === "sessions" ? "sessions" : args.view === "job_time" ? "job_time" : args.view === "floor_reports" || args.view === "scrap" ? "floor_reports" : "jobs";
    case "get_late_or_risky_work_orders": case "search_bina_work_orders": case "compare_bina_order_to_gestelit_job": return "work_orders_risk";
    case "get_new_bina_job_candidates": return "release_candidates";
    case "get_bina_weekly_snapshot": return args.compare === "weeks" ? "weekly_compare" : "weekly_incoming";
    case "get_material_readiness": return "material_readiness";
    case "get_open_debts": case "get_supplier_invoice_summary": return "open_debts";
    case "get_sales_period_comparison": return "sales_periods";
    case "get_supplier_aging": return "debt_aging";
    case "get_sales_invoice_summary": return "sales_invoices";
    case "build_sales_activity_table": return args.mode === "inactive_customers" ? "sales_inactive" : "sales_activity";
    case "get_sales_activity_log": case "get_sales_followups_due": return "sales_activity";
    case "get_delivery_status": return "deliveries";
    // Without a search the question is about spend across suppliers; with one, about an item.
    case "get_procurement_analysis": return str(args, "search") || args.supplier_code ? "purchase_summary" : "supplier_summary";
    case "get_paper_analysis": return "purchase_summary";
    case "get_supplier_summary": return "supplier_summary";
    case "get_landed_costs": return "landed_costs";
    case "get_labour_table": return args.view === "worker_day" || args.view === undefined ? "labour_day" : "labour_job_cost";
    case "query_analytics": case "get_open_purchase_requests": case "search_purchase_lines": case "get_material_blockers": return "analytics";
    default: return null;
  }
}

/** Analytics plans: projected columns or groupBy + measure outputs (m0 …) with their meaning. */
function analyticsColumns(data: unknown, rows: Row[]): AiTableColumn[] | null {
  const plan = (data as { plan?: { columns?: string[]; groupBy?: string[]; measures?: Array<{ op: string; column?: string }> } } | null)?.plan;
  if (!plan) return null;
  if (plan.measures?.length) {
    const ops: Record<string, string> = { count: "מספר", sum: "סה״כ", avg: "ממוצע", min: "מינימום", max: "מקסימום" };
    // A grouping field without a Hebrew label is not shown (never an English header); measures always are.
    return [
      ...(plan.groupBy ?? []).flatMap((key) => (fieldLabel(key) ? [{ key, label: fieldLabel(key)!, type: "text" as const }] : [])),
      ...plan.measures.map((measure, index) => ({
        key: `m${index}`,
        label: measure.column ? `${ops[measure.op] ?? measure.op} ${fieldLabel(measure.column) ?? ""}`.trim() : ops[measure.op] ?? measure.op,
        type: measure.op === "count" ? ("integer" as const) : ("decimal" as const),
        sum: measure.op === "count" || measure.op === "sum",
      })),
    ];
  }
  return plan.columns?.length ? inferColumns(rows, plan.columns).filter((column) => plan.columns!.includes(column.key)) : null;
}

/** "Do the user's words ask for a table?" (§4.6: always attach then). */
export const TABLE_INTENT = /טבל|רשימ|אקסל|excel|xlsx|ייצוא|לייצא|פירוט/i;
export const hasTableIntent = (text: string) => TABLE_INTENT.test(text);

export type BuiltTable = {
  kind: TableKind;
  title: string;
  columns: AiTableColumn[];
  rows: Array<Record<string, AiTableCell>>;
  totals: Record<string, AiTableCell> | null;
  currency: string | null | "mixed";
  followups: string[];
  caveat: string | null;
  summaries: XlsxSheet[];
  /** The dock's view when it differs from the detail rows (kind `display`). */
  preview?: { columns: AiTableColumn[]; rows: Array<Record<string, AiTableCell>>; totals: Record<string, AiTableCell> | null } | null;
  alwaysAttach?: boolean;
  /** How directly the kind answers a question (KindDef.rank). */
  rank: number;
  /** The newest sync time of the rows, when the tool gave one ("עדכניות BINA" in the פרטים sheet). */
  freshness?: string | null;
};

/** Rows of a tool result as a table: columns from the kind, Hebrew labels, enum words, totals over all rows. */
export function buildTable(tool: string, args: Record<string, unknown>, data: unknown): BuiltTable | null {
  const kind = kindForTool(tool, args);
  if (!kind) return null;
  const def = KINDS[kind];
  const raw = def.rows(data).slice(0, AI_TABLE_MAX_ROWS).map(flattenRow);
  const labels = { ...(def.labels ?? {}), ...(def.labelsFor?.(args, raw) ?? {}) };
  const inferred = (kind === "analytics" ? analyticsColumns(data, raw) : null) ?? inferColumns(raw, def.columns ?? [], labels);
  const constant = (key: string) => new Set(raw.map((row) => JSON.stringify(row[key] ?? null))).size <= 1;
  const columns = inferred
    .filter((column) => !def.strict || def.columns?.includes(column.key))
    .filter((column) => !(def.hideWhenConstant?.includes(column.key) && constant(column.key)))
    .map((column) => ({ ...column, ...(labels[column.key] ?? {}) }))
    .map((column) => (def.noTotals?.includes(column.key) ? { ...column, sum: false } : column));
  if (!columns.length) return null;
  const rows = projectRows(raw, columns);
  const currency = singleCurrency(raw);
  const unit = singleCurrency(raw, "unit");
  const money = currency && currency !== "mixed" ? currency : null;
  const finalColumns = columns.map((column) => (column.type === "money" || column.type === "unit_price") && money && !column.fixedCurrency ? { ...column, currency: money } : column);
  const shown = def.display?.(args, rows, currency) ?? null;
  const previewColumns = shown?.columns.map((column) => (column.type === "money" || column.type === "unit_price") && money && !column.fixedCurrency ? { ...column, currency: money } : column);
  // Mixed currencies matter only when a money column follows the rows' currency (landed cost is all ₪).
  const floatingMoney = finalColumns.some((column) => (column.type === "money" || column.type === "unit_price") && !column.fixedCurrency);
  const tableCurrency = currency === "mixed" && !floatingMoney ? null : currency;
  return {
    kind,
    // An analytics title reads the plan the tool echoed (dataset, groupBy) when the call's args do not carry it.
    title: def.title(kind === "analytics" ? { ...(((data as { plan?: Record<string, unknown> } | null)?.plan) ?? {}), ...args } : args, tool),
    rank: def.rank ?? 2,
    columns: finalColumns,
    rows,
    totals: computeTotals(rows, finalColumns, { currency, unit }),
    currency: tableCurrency,
    followups: def.followups(args).slice(0, 3),
    caveat: def.caveat?.(raw) ?? null,
    summaries: def.summaries?.(rows, finalColumns).filter((sheet) => sheet.rows.length > 0) ?? [],
    preview: shown && previewColumns ? { columns: previewColumns, rows: shown.rows, totals: computeTotals(shown.rows, previewColumns, { currency }) } : null,
    ...(def.alwaysAttach ? { alwaysAttach: true } : {}),
  };
}

/**
 * One table from several calls of the same tool and kind (readiness read job by job, two searches): rows deduped,
 * totals over the merged rows, the first call's title unless the calls differ (then the kind's generic title).
 */
export function mergeBuilt(tables: BuiltTable[], tool: string, argsList: Array<Record<string, unknown>>): BuiltTable {
  const [first] = tables;
  if (tables.length === 1) return first;
  const columns = [...first.columns];
  for (const table of tables.slice(1)) for (const column of table.columns) if (!columns.some((known) => known.key === column.key)) columns.push(column);
  const seen = new Set<string>();
  const rows: Array<Record<string, AiTableCell>> = [];
  for (const table of tables) {
    for (const row of table.rows) {
      const full = Object.fromEntries(columns.map((column) => [column.key, row[column.key] ?? null]));
      const id = JSON.stringify(full);
      if (seen.has(id)) continue;
      seen.add(id);
      rows.push(full);
    }
  }
  const currencies = new Set(tables.map((table) => table.currency ?? "ILS"));
  const currency = currencies.size > 1 || currencies.has("mixed") ? "mixed" : first.currency;
  const titles = new Set(tables.map((table) => table.title));
  const def = KINDS[first.kind];
  return {
    ...first,
    title: titles.size === 1 ? first.title : def.title(Object.fromEntries(Object.entries(argsList[0] ?? {}).filter(([key]) => !["work_order_id", "search"].includes(key))), tool),
    columns,
    rows: rows.slice(0, AI_TABLE_MAX_ROWS),
    totals: computeTotals(rows, columns, { currency }),
    currency,
    summaries: def.summaries?.(rows, columns).filter((sheet) => sheet.rows.length > 0) ?? [],
    preview: null,
    freshness: tables.map((table) => table.freshness ?? null).filter((value): value is string => Boolean(value)).sort().at(-1) ?? null,
  };
}

/**
 * Two weeks of incoming jobs as ONE comparison table (§4.5, the weekly chip "השבוע מול שבוע שעבר"): a figure per
 * row, a column per week (newest first) and the change. Counted from the same rows as the week table.
 */
export function compareWeeks(weeks: Array<{ built: BuiltTable; start: string | null }>): BuiltTable {
  const ordered = [...weeks].sort((a, b) => String(b.start ?? "9999").localeCompare(String(a.start ?? "9999")));
  const label = (start: string | null) => (start ? `שבוע מ-${dayText(start)}` : "השבוע");
  const count = (rows: Array<Record<string, AiTableCell>>, test: (row: Record<string, AiTableCell>) => boolean) => rows.filter(test).length;
  const metrics: Array<[string, (rows: Array<Record<string, AiTableCell>>) => number]> = [
    ["עבודות שנכנסו", (rows) => rows.length],
    ["לקוחות", (rows) => new Set(rows.map((row) => row.customer_name)).size],
    ["להכנה", (rows) => count(rows, (row) => row.prepare === "להכין")],
    ["חומר לא מאושר במלאי", (rows) => count(rows, (row) => row.material_state === "לא מאושר במלאי")],
    ["כמות BINA", (rows) => rows.reduce((sum, row) => sum + (typeof row.bina_quantity === "number" ? row.bina_quantity : 0), 0)],
  ];
  const columns: AiTableColumn[] = [
    { key: "metric", label: "מדד", type: "text" },
    ...ordered.map((week, index) => ({ key: `w${index}`, label: label(week.start), type: "integer" as const })),
    ...(ordered.length === 2 ? [{ key: "diff", label: "שינוי", type: "integer" as const }] : []),
  ];
  const rows = metrics.map(([name, measure]) => {
    const values = ordered.map((week) => measure(week.built.rows));
    return { metric: name, ...Object.fromEntries(values.map((value, index) => [`w${index}`, value])), ...(ordered.length === 2 ? { diff: values[0] - values[1] } : {}) } as Record<string, AiTableCell>;
  });
  const first = ordered[0].built;
  return {
    ...first,
    kind: "weekly_compare",
    // "area · period" like every table title, so the file is named "השוואת עבודות שנכנסו …".
    title: ordered.length === 2 ? `השוואת עבודות שנכנסו · ${label(ordered[0].start)} מול ${label(ordered[1].start)}` : "השוואת שבועות",
    rank: 3,
    columns,
    rows,
    totals: null,
    currency: null,
    followups: KINDS.weekly_compare.followups({}),
    caveat: null,
    summaries: [],
    preview: null,
    alwaysAttach: true,
    freshness: ordered.map((week) => week.built.freshness ?? null).filter((value): value is string => Boolean(value)).sort().at(-1) ?? null,
  };
}

/** §4.6 when to attach: always for a table request (≥1 row); otherwise a list of ≥5 rows. */
export function shouldAttach(table: BuiltTable | null, tableIntent: boolean) {
  if (!table || !table.rows.length) return false;
  return tableIntent || Boolean(table.alwaysAttach) || table.rows.length >= 5;
}

/** What the browser gets. No expiry: links do not expire for their owner. */
export function tableArtifact(table: BuiltTable, saved: { id: string }, options: { downloadBase?: string; truncated?: boolean; now?: Date } = {}): AiTableArtifact {
  const shown = table.preview ?? null;
  return {
    id: saved.id,
    kind: table.kind,
    title: table.title,
    columns: shown?.columns ?? table.columns,
    previewRows: (shown?.rows ?? table.rows).slice(0, AI_TABLE_PREVIEW_ROWS),
    totalRows: (shown?.rows ?? table.rows).length,
    truncated: options.truncated || table.rows.length >= AI_TABLE_MAX_ROWS,
    totals: shown ? shown.totals : table.totals,
    ...(table.currency && table.currency !== "mixed" && table.currency !== "ILS" ? { currency: table.currency } : {}),
    followups: table.followups,
    note: [
      shown ? `הקובץ והטבלה המלאה כוללים את ${table.rows.length} השורות.` : null,
      table.caveat,
      table.currency === "mixed" ? "סכומים במטבעות שונים אינם מסוכמים." : null,
      "הנתונים מתעדכנים בכל הורדה.",
    ].filter(Boolean).join(" "),
    downloadUrl: `${options.downloadBase ?? "/api/admin/ai/tables"}/${saved.id}?format=xlsx`,
    generatedAt: (options.now ?? new Date()).toISOString(),
  };
}

/** What the model sees instead of the rows when a table was attached: counts, totals and a short sample. */
export function tableSummaryForModel(table: BuiltTable, artifact: AiTableArtifact, sample = 20) {
  return {
    table: { id: artifact.id, title: artifact.title, shownToUser: true, rowCount: table.rows.length, columns: artifact.columns.map((column) => column.label), totals: artifact.totals ?? null, currency: table.currency === "mixed" ? "mixed" : table.currency ?? "ILS", ...(table.preview ? { shownRows: table.preview.rows } : {}) },
    sampleRows: table.rows.slice(0, sample),
    instruction: "The user already sees this table and an Excel button. Do not restate rows or columns; give the conclusion in headline and ≤3 notes not visible in the table.",
  };
}

/** The spec saved in ai_table_exports (channel "purchase_table"). Args are stored as the model sent them (validated by the tool on re-run). */
const cleanArgs = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined).map(([key, value]) => [key.slice(0, 40), typeof value === "string" ? value.slice(0, 300) : value]));

export function genericSpec(kind: TableKind, tool: string, args: Record<string, unknown>, more: Array<Record<string, unknown>> = []): GenericTableSpec {
  return { v: TABLE_SPEC_VERSION, table: kind, tool, args: cleanArgs(args), ...(more.length ? { more: more.slice(0, 11).map(cleanArgs) } : {}) };
}

export function parseGenericSpec(value: Record<string, unknown>): GenericTableSpec | null {
  if (value.v !== TABLE_SPEC_VERSION || typeof value.tool !== "string" || typeof value.table !== "string" || !(value.table in KINDS)) return null;
  if (!value.args || typeof value.args !== "object" || Array.isArray(value.args)) return null;
  if (kindForTool(value.tool, value.args as Record<string, unknown>) !== value.table) return null;
  const more = value.more === undefined ? [] : value.more;
  if (!Array.isArray(more) || more.length > 11) return null;
  for (const args of more) {
    if (!args || typeof args !== "object" || Array.isArray(args) || kindForTool(value.tool, args as Record<string, unknown>) !== value.table) return null;
  }
  return { v: 2, table: value.table as TableKind, tool: value.tool, args: value.args as Record<string, unknown>, ...(more.length ? { more: more as Array<Record<string, unknown>> } : {}) };
}

export type ToolRunner = (name: string, args: Record<string, unknown>, context: { identity: string; role: PortalRole; signal?: AbortSignal; maxRows: number; tableIntent: boolean; noAttach: true }) => Promise<{ data: unknown; freshness?: string | null }>;

/** Re-runs a stored spec for its owner (download, table page, saved report): role-checked against the CURRENT role. */
export async function runGenericSpec(spec: GenericTableSpec, viewer: { id: string; role: PortalRole }, runTool: ToolRunner, signal?: AbortSignal): Promise<BuiltTable> {
  const calls = [spec.args, ...(spec.more ?? [])];
  for (const args of calls) if (!canUseAiTool(viewer.role, spec.tool, args)) throw new Error("AI_TABLE_FORBIDDEN");
  const compare = spec.table === "weekly_compare";
  const tables: BuiltTable[] = [];
  for (const args of calls) {
    const result = await runTool(spec.tool, args, { identity: viewer.id, role: viewer.role, signal, maxRows: AI_TABLE_MAX_ROWS, tableIntent: true, noAttach: true });
    // A week comparison re-reads each week as the week table, then compares them.
    const table = buildTable(spec.tool, compare ? Object.fromEntries(Object.entries(args).filter(([key]) => key !== "compare")) : args, result.data);
    if (!table) throw new Error("AI_TABLE_SPEC_INVALID");
    tables.push({ ...table, freshness: result.freshness ?? null });
  }
  if (compare) return compareWeeks(tables.map((table, index) => ({ built: table, start: typeof calls[index].start === "string" ? (calls[index].start as string) : null })));
  return mergeBuilt(tables, spec.tool, calls);
}

const describeArgs = (args: Record<string, unknown>): Array<[string, string]> => {
  const names: Record<string, string> = { from: "מתאריך", to: "עד תאריך", date_from: "מתאריך", date_to: "עד תאריך", compare: "השוואה", search: "חיפוש", view: "תצוגה", station: "תחנה", customer: "לקוח", salesperson: "איש מכירות", mode: "קיבוץ", days: "ימים בלי פעילות", start: "שבוע מתאריך", only_late: "רק באיחור", overdue_only: "רק מה שעבר פירעון", party_type: "צד", event_type: "סוג פעילות", delivery_state: "מצב משלוח" };
  const values: Record<string, Record<string, string>> = {
    party_type: { customer: "לקוחות", supplier: "ספקים" },
    mode: { list: "רשימה", by_salesperson: "לפי איש מכירות", by_salesperson_type: "לפי איש מכירות וסוג", by_customer: "לפי לקוח", inactive_customers: "לקוחות בלי פעילות" },
    view: { list: "רשימה", jobs: "עבודות", sessions: "משמרות", floor_reports: "דיווחי רצפה", scrap: "פסולים", worker_day: "יום עובד", job_cost: "עלות לפי פק״ע", worker_rated: "תפוקה מול תקן", aging: "לפי גיל חוב", job_time: "זמן לפי עבודה" },
    compare: { previous_period: "התקופה הקודמת", previous_year: "אשתקד", weeks: "שבוע מול שבוע" },
  };
  // Row caps and paging are mechanics, not filters the reader set.
  const skip = new Set(["limit", "offset", "max_rows"]);
  return Object.entries(args).flatMap(([key, value]): Array<[string, string]> => {
    if (skip.has(key) || value === null || value === undefined || value === "" || typeof value === "object") return [];
    if (!names[key] && !FIELD_DEFS[key]) return []; // never an English key in the פרטים sheet
    const text = typeof value === "boolean" ? (value ? "כן" : "לא") : values[key]?.[String(value)] ?? ENUM_LABELS[key]?.[String(value)] ?? (typeof value === "string" ? dayText(value) : String(value)).slice(0, 80);
    return [[names[key] ?? fieldLabel(key) ?? key, text]];
  });
};

/** Workbook: פירוט → סיכומים → פרטים (§3.7), from the database rows only. */
export function genericWorkbook(table: BuiltTable, spec: GenericTableSpec, meta: { generatedBy?: string | null; sources?: string[]; now?: Date; freshness?: string | null } = {}): XlsxWorkbookSpec {
  const range = rangeText(spec.args) || null;
  const details: XlsxDetails = {
    title: table.title,
    range,
    filters: describeArgs(spec.args),
    generatedAt: meta.now ?? new Date(),
    generatedBy: meta.generatedBy ?? null,
    source: meta.sources?.length ? meta.sources.map(aiSourceLabel).join(", ") : "גסטליט / BINA",
    freshness: meta.freshness ?? table.freshness ?? null,
    rowCount: table.rows.length,
    caveats: [
      table.caveat,
      table.currency === "mixed" ? "הטבלה כוללת כמה מטבעות; סכומים לא סוכמו בין מטבעות." : null,
      table.rows.length >= AI_TABLE_MAX_ROWS ? `הטבלה מוגבלת ל-${AI_TABLE_MAX_ROWS} שורות. צמצמו טווח או חיפוש.` : null,
      "נבנה מתשובת שאלו; הנתונים נקראים מחדש בכל הורדה.",
    ].filter((line): line is string => Boolean(line)),
  };
  return {
    sheets: [detailSheet("פירוט", fileColumns(table.columns, table.rows), table.rows, { currency: table.currency }), ...table.summaries],
    details,
  };
}

/** Pairs where the second column only repeats the first when equal on every row ("סכום" = "יתרה פתוחה" on a collection list). */
const REPEATING_COLUMNS: Array<[string, string]> = [["open_amount", "total_amount"]];

/** The file's columns: a column that repeats another one on every row is left out (the dock drops it too). */
export function fileColumns(columns: AiTableColumn[], rows: Array<Record<string, AiTableCell>>): AiTableColumn[] {
  if (!rows.length) return columns;
  const keys = new Set(columns.map((column) => column.key));
  const drop = new Set(REPEATING_COLUMNS.filter(([kept, repeat]) => keys.has(kept) && keys.has(repeat) && rows.every((row) => row[kept] === row[repeat])).map(([, repeat]) => repeat));
  return drop.size ? columns.filter((column) => !drop.has(column.key)) : columns;
}
