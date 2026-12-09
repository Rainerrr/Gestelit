import type { XlsxDetails, XlsxSheet, XlsxWorkbookSpec } from "@/lib/export/xlsx";
import type { PortalRole } from "@/lib/auth/portal-policy";
import { canUseAiTool } from "@/lib/auth/portal-policy";
import { CUSTOMER_DEBT_CAVEAT_HE } from "@/lib/ai/finance-caveats";
import { aiSourceLabel } from "@/lib/ai/source-labels";
import {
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

/**
 * The generic result-table channel (admin spec §4.6). Any list a tool gathers maps to a TableKind; the server saves
 * the closed spec { kind, tool, args } (never rows, never model text), sends the rows to the browser only, and the
 * download / "פתיחה כטבלה" re-run the same tool for the same signed-in owner, role-checked again. Columns, Hebrew
 * labels, totals (R7-safe), follow-ups and summary sheets come from the kind's definition.
 */

export type TableKind =
  | "purchase_lines" | "purchase_summary" | "jobs" | "work_orders_risk" | "release_candidates" | "sessions"
  | "floor_reports" | "open_debts" | "debt_aging" | "sales_invoices" | "sales_activity" | "deliveries" | "supplier_summary"
  | "landed_costs" | "labour_day" | "labour_job_cost" | "analytics";

export const TABLE_SPEC_VERSION = 2;
export type GenericTableSpec = { v: 2; table: TableKind; tool: string; args: Record<string, unknown> };

type Row = Record<string, unknown>;
type KindDef = {
  title: (args: Record<string, unknown>) => string;
  /** Rows of the tool result (before flattening). */
  rows: (data: unknown) => Row[];
  /** Preferred column order (keys after flattening); other non-internal fields follow, max 16 columns. */
  columns?: string[];
  /** Column overrides for keys the generic dictionary does not know. */
  labels?: Record<string, Partial<AiTableColumn>>;
  followups: (args: Record<string, unknown>) => string[];
  /** Extra summary sheets ("סיכום לפי …"), placed after the detail sheet. */
  summaries?: (rows: Array<Record<string, AiTableCell>>) => XlsxSheet[];
  caveat?: (rows: Row[]) => string | null;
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
const span = (args: Record<string, unknown>) => {
  const from = str(args, "from") || str(args, "date_from");
  const to = str(args, "to") || str(args, "date_to");
  return from || to ? ` · ${[from, to].filter(Boolean).map((day) => day.split("-").reverse().join(".")).join("–")}` : "";
};
const searchPart = (args: Record<string, unknown>) => (str(args, "search") ? ` · ${str(args, "search").slice(0, 40)}` : "");

/** Groups rows and sums numeric keys: the "סיכום לפי …" sheets. */
export function summarize(rows: Array<Record<string, AiTableCell>>, by: Array<{ key: string; label: string }>, sums: Array<{ key: string; label: string; type: AiTableColumn["type"] }>, name: string, options: { count?: string; order?: string[] } = {}): XlsxSheet {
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
    ...sums.map((field) => ({ key: field.key, label: field.label, type: field.type, sum: true })),
  ];
  return { name, columns: toXlsxColumns(columns, { currency }), rows: list };
}

const AGING_ORDER = ["שוטף", "1-30", "31-60", "61-90", "90+"];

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
    columns: ["supplier_name", "supplier_code", "supplier_role", "currency", "invoice_count", "line_count", "line_amount", "open_balance", "overdue_balance"],
    labels: { invoice_count: { label: "חשבוניות", type: "integer", sum: true }, line_count: { label: "שורות", type: "integer", sum: true } },
    followups: () => ["ספקים שהמחיר שלהם עלה ברבעון", "רק ספקי חומר גלם"],
  },
  jobs: {
    title: (args) => (args.only_late === true ? "עבודות באיחור" : "עבודות פתוחות") + searchPart(args),
    rows: pick(),
    columns: ["job_number", "customer_name", "due_date", "due_state", "current_station", "route_position", "next_station", "good", "planned", "scrap", "completion_percent", "active_sessions", "days_late"],
    labels: { due_state: { label: "מצב" }, route_position: { label: "מסלול" }, active_sessions: { label: "במשמרת", type: "integer" }, good: { label: "תקינות", type: "integer" }, scrap: { label: "פסולים", type: "integer" } },
    followups: () => ["למה הן באיחור ואיפה תקועות", "עבודות להיום בלי משמרת", "זמן ברוטו מול נטו בעבודות שהושלמו החודש"],
  },
  work_orders_risk: {
    title: (args) => `פק״עות בסיכון${searchPart(args)}`,
    rows: pick(),
    columns: ["work_order_id", "customer_name", "title", "due_at", "status_text", "link_status", "bina_quantity", "gestelit_job_number", "gestelit_planned_quantity", "gestelit_completed_good"],
    followups: () => ["מה חוסם את הפק״עות האלה", "מה חסר לשחרור"],
  },
  release_candidates: {
    title: () => "פק״עות מוכנות לשחרור",
    rows: pick(),
    columns: ["work_order_id", "customer_name", "title", "received_at", "due_at", "status_text", "bina_quantity"],
    followups: () => ["מה חוסם את הפק״עות שלא מוכנות", "רק מה שהתקבל השבוע"],
  },
  sessions: {
    title: (args) => `משמרות${span(args)}${searchPart(args)}`,
    rows: pick(),
    columns: ["started_at", "ended_at", "job_number", "station_name", "worker_name", "gross_hours", "net_hours", "setup_hours", "stoppage_hours", "good", "scrap", "scrap_pct", "closed_note"],
    labels: { closed_note: { label: "הערה" } },
    followups: () => ["פסולים לפי תחנה החודש", "רק משמרות שנסגרו אוטומטית"],
    summaries: (rows) => [summarize(rows, [{ key: "station_name", label: "תחנה" }], [
      { key: "gross_hours", label: "ברוטו (ש׳)", type: "hours" }, { key: "net_hours", label: "נטו (ש׳)", type: "hours" },
      { key: "good", label: "תקינות", type: "integer" }, { key: "scrap", label: "פסולים", type: "integer" },
    ], "סיכום לפי תחנה", { count: "משמרות" })],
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
    title: (args) => `חשבוניות פתוחות${searchPart(args)}`,
    rows: pick(),
    columns: ["party_name", "party_type", "kind", "document_no", "document_at", "due_at", "overdue_days", "aging_bucket", "total_amount", "open_amount", "currency", "paid_status", "salesperson", "related_work_order_id"],
    followups: () => ["רשימה לגבייה לפי לקוח (הערכה)", "חוב לקוחות לפי גיל חוב", "רק מה שעבר פירעון"],
    summaries: (rows) => [
      summarize(rows, [{ key: "party_name", label: "לקוח / ספק" }, { key: "currency", label: "מטבע" }], [{ key: "open_amount", label: "יתרה פתוחה", type: "money" }], "סיכום לפי לקוח", { count: "חשבוניות" }),
      summarize(rows, [{ key: "aging_bucket", label: "גיל חוב" }, { key: "currency", label: "מטבע" }], [{ key: "open_amount", label: "יתרה פתוחה", type: "money" }], "סיכום לפי גיל חוב", { count: "חשבוניות", order: AGING_ORDER }),
    ],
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
    title: (args) => (args.mode === "list" ? "פעילויות מכירה" : args.mode === "by_customer" ? "פעילות מכירה לפי לקוח" : "פעילות מכירה לפי איש מכירות") + span(args),
    rows: pick(),
    columns: ["salesperson", "customer_name", "event_type", "count", "event_at", "status", "raw_note", "next_action_date", "customer_code", "account_manager"],
    labels: { count: { label: "פעילויות", type: "integer", sum: true }, raw_note: { label: "הערות" } },
    followups: () => ["למי לחזור היום", "לקוחות BINA בלי פעילות 60 יום"],
    summaries: (rows) => (rows.some((row) => typeof row.count === "number") ? [] : [summarize(rows, [{ key: "salesperson", label: "איש מכירות" }], [], "סיכום לפי איש מכירות", { count: "פעילויות" })]),
  },
  deliveries: {
    title: (args) => `תעודות משלוח${searchPart(args)}`,
    rows: pick(),
    columns: ["delivery_no", "customer_name", "delivery_at", "sent_at", "delivery_state", "carrier", "tracking_no", "work_order_id", "invoice_no"],
    followups: () => ["רק משלוחים פתוחים"],
  },
  landed_costs: {
    title: (args) => `תיקי יבוא${searchPart(args)}`,
    rows: pick("files"),
    columns: ["reference", "supplier_name", "paper_type", "total_tons", "estimated.total_ils", "estimated.per_ton_ils", "final.total_ils", "final.per_ton_ils"],
    followups: () => ["תיקי יבוא מול רכש מקומי השנה", "השוואת עלות לטון בין התיקים"],
  },
  labour_day: {
    title: (args) => `נוכחות ושעות${span(args)}`,
    rows: pick(),
    columns: ["work_date", "worker_name", "worker_code", "clock_in_at", "clock_out_at", "gross_hours", "net_hours", "setup_hours", "stoppage_hours", "deviation_hours", "flag"],
    labels: { flag: { label: "לבדיקה" } },
    followups: () => ["מי חרג השבוע", "שעות נטו לפי עובד החודש"],
    summaries: (rows) => [summarize(rows, [{ key: "worker_name", label: "עובד" }], [{ key: "gross_hours", label: "ברוטו (ש׳)", type: "hours" }, { key: "net_hours", label: "נטו (ש׳)", type: "hours" }], "סיכום לפי עובד", { count: "ימים" })],
  },
  labour_job_cost: {
    title: (args) => (args.view === "worker_rated" ? "תפוקה מול תקן" : "עלות עבודה לפי פק״ע") + span(args),
    rows: pick(),
    columns: ["job_number", "customer_name", "worker_name", "worker_code", "station_name", "workers", "sessions", "gross_hours", "production_hours", "setup_hours", "stoppage_hours", "good", "scrap", "labour_cost", "uncosted_hours", "units_per_hour", "rated_units_per_hour", "pct_of_rated", "flag"],
    labels: { workers: { label: "עובדים", type: "integer" }, uncosted_hours: { label: "ללא תעריף (ש׳)", type: "hours" }, units_per_hour: { label: "יח׳ לשעה", type: "decimal" }, rated_units_per_hour: { label: "תקן לשעה", type: "decimal" }, flag: { label: "הערה" } },
    followups: () => ["עובדים מתחת ל-80% מהתקן", "עלות עבודה לפי פק״ע מול כמות"],
  },
  analytics: { title: () => "תוצאות השאילתה", rows: pick(), followups: () => [] },
};

/** Which kind a tool's rows become. Tools not listed fall back to "analytics" when they return a list. */
export function kindForTool(tool: string, args: Record<string, unknown> = {}): TableKind | null {
  switch (tool) {
    case "build_purchase_table": return null; // has its own spec (purchase-table.ts)
    case "get_gestelit_manufacturing_overview": return "jobs";
    case "get_production_table": return args.view === "sessions" ? "sessions" : args.view === "floor_reports" || args.view === "scrap" ? "floor_reports" : "jobs";
    case "get_late_or_risky_work_orders": case "search_bina_work_orders": case "compare_bina_order_to_gestelit_job": return "work_orders_risk";
    case "get_new_bina_job_candidates": return "release_candidates";
    case "get_open_debts": case "get_supplier_invoice_summary": return "open_debts";
    case "get_supplier_aging": return "debt_aging";
    case "get_sales_invoice_summary": return "sales_invoices";
    case "get_sales_activity_log": case "get_sales_followups_due": case "build_sales_activity_table": return "sales_activity";
    case "get_delivery_status": return "deliveries";
    // Without a search the question is about spend across suppliers; with one, about an item.
    case "get_procurement_analysis": return str(args, "search") || args.supplier_code ? "purchase_summary" : "supplier_summary";
    case "get_paper_analysis": return "purchase_summary";
    case "get_supplier_summary": return "supplier_summary";
    case "get_landed_costs": return "landed_costs";
    case "get_labour_table": return args.view === "worker_day" || args.view === undefined ? "labour_day" : "labour_job_cost";
    case "query_analytics": case "get_material_readiness": case "get_open_purchase_requests": case "search_purchase_lines": case "get_material_blockers": return "analytics";
    default: return null;
  }
}

/** Analytics plans: projected columns or groupBy + measure outputs (m0 …) with their meaning. */
function analyticsColumns(data: unknown, rows: Row[]): AiTableColumn[] | null {
  const plan = (data as { plan?: { columns?: string[]; groupBy?: string[]; measures?: Array<{ op: string; column?: string }> } } | null)?.plan;
  if (!plan) return null;
  if (plan.measures?.length) {
    const ops: Record<string, string> = { count: "מספר", sum: "סה״כ", avg: "ממוצע", min: "מינימום", max: "מקסימום" };
    return [
      ...(plan.groupBy ?? []).map((key) => ({ key, label: fieldLabel(key), type: "text" as const })),
      ...plan.measures.map((measure, index) => ({
        key: `m${index}`,
        label: measure.column ? `${ops[measure.op] ?? measure.op} ${fieldLabel(measure.column)}` : ops[measure.op] ?? measure.op,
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
};

/** Rows of a tool result as a table: columns from the kind, Hebrew labels, enum words, totals over all rows. */
export function buildTable(tool: string, args: Record<string, unknown>, data: unknown): BuiltTable | null {
  const kind = kindForTool(tool, args);
  if (!kind) return null;
  const def = KINDS[kind];
  const raw = def.rows(data).slice(0, AI_TABLE_MAX_ROWS).map(flattenRow);
  const inferred = (kind === "analytics" ? analyticsColumns(data, raw) : null) ?? inferColumns(raw, def.columns ?? []);
  const columns = inferred.map((column) => ({ ...column, ...(def.labels?.[column.key] ?? {}) }));
  if (!columns.length) return null;
  const rows = projectRows(raw, columns);
  const currency = singleCurrency(raw);
  const unit = singleCurrency(raw, "unit");
  const money = currency && currency !== "mixed" ? currency : null;
  const finalColumns = columns.map((column) => (column.type === "money" || column.type === "unit_price") && money ? { ...column, currency: money } : column);
  return {
    kind,
    title: def.title(args),
    columns: finalColumns,
    rows,
    totals: computeTotals(rows, finalColumns, { currency, unit }),
    currency,
    followups: def.followups(args).slice(0, 3),
    caveat: def.caveat?.(raw) ?? null,
    summaries: def.summaries?.(rows).filter((sheet) => sheet.rows.length > 0) ?? [],
  };
}

/** §4.6 when to attach: always for a table request (≥1 row); otherwise a list of ≥5 rows. */
export function shouldAttach(table: BuiltTable | null, tableIntent: boolean) {
  if (!table || !table.rows.length) return false;
  return tableIntent || table.rows.length >= 5;
}

/** What the browser gets. No expiry: links do not expire for their owner. */
export function tableArtifact(table: BuiltTable, saved: { id: string }, options: { downloadBase?: string; truncated?: boolean; now?: Date } = {}): AiTableArtifact {
  return {
    id: saved.id,
    kind: table.kind,
    title: table.title,
    columns: table.columns,
    previewRows: table.rows.slice(0, AI_TABLE_PREVIEW_ROWS),
    totalRows: table.rows.length,
    truncated: options.truncated || table.rows.length >= AI_TABLE_MAX_ROWS,
    totals: table.totals,
    ...(table.currency && table.currency !== "mixed" && table.currency !== "ILS" ? { currency: table.currency } : {}),
    followups: table.followups,
    note: [table.caveat, table.currency === "mixed" ? "סכומים במטבעות שונים אינם מסוכמים." : null, "הנתונים מתעדכנים בכל הורדה."].filter(Boolean).join(" "),
    downloadUrl: `${options.downloadBase ?? "/api/admin/ai/tables"}/${saved.id}?format=xlsx`,
    generatedAt: (options.now ?? new Date()).toISOString(),
  };
}

/** What the model sees instead of the rows when a table was attached: counts, totals and a short sample. */
export function tableSummaryForModel(table: BuiltTable, artifact: AiTableArtifact, sample = 20) {
  return {
    table: { id: artifact.id, title: artifact.title, shownToUser: true, rowCount: table.rows.length, columns: table.columns.map((column) => column.label), totals: table.totals, currency: table.currency },
    sampleRows: table.rows.slice(0, sample),
    instruction: "The user already sees this table and an Excel button. Do not restate rows or columns; give the conclusion in headline and ≤3 notes not visible in the table.",
  };
}

/** The spec saved in ai_table_exports (channel "purchase_table"). Args are stored as the model sent them (validated by the tool on re-run). */
export function genericSpec(kind: TableKind, tool: string, args: Record<string, unknown>): GenericTableSpec {
  const clean = Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined).map(([key, value]) => [key.slice(0, 40), typeof value === "string" ? value.slice(0, 300) : value]));
  return { v: TABLE_SPEC_VERSION, table: kind, tool, args: clean };
}

export function parseGenericSpec(value: Record<string, unknown>): GenericTableSpec | null {
  if (value.v !== TABLE_SPEC_VERSION || typeof value.tool !== "string" || typeof value.table !== "string" || !(value.table in KINDS)) return null;
  if (!value.args || typeof value.args !== "object" || Array.isArray(value.args)) return null;
  if (kindForTool(value.tool, value.args as Record<string, unknown>) !== value.table) return null;
  return { v: 2, table: value.table as TableKind, tool: value.tool, args: value.args as Record<string, unknown> };
}

export type ToolRunner = (name: string, args: Record<string, unknown>, context: { identity: string; role: PortalRole; signal?: AbortSignal; maxRows: number; tableIntent: boolean; noAttach: true }) => Promise<{ data: unknown }>;

/** Re-runs a stored spec for its owner (download, table page, saved report): role-checked against the CURRENT role. */
export async function runGenericSpec(spec: GenericTableSpec, viewer: { id: string; role: PortalRole }, runTool: ToolRunner, signal?: AbortSignal): Promise<BuiltTable> {
  if (!canUseAiTool(viewer.role, spec.tool, spec.args)) throw new Error("AI_TABLE_FORBIDDEN");
  const result = await runTool(spec.tool, spec.args, { identity: viewer.id, role: viewer.role, signal, maxRows: AI_TABLE_MAX_ROWS, tableIntent: true, noAttach: true });
  const table = buildTable(spec.tool, spec.args, result.data);
  if (!table) throw new Error("AI_TABLE_SPEC_INVALID");
  return table;
}

const describeArgs = (args: Record<string, unknown>): Array<[string, string]> => {
  const names: Record<string, string> = { from: "מתאריך", to: "עד תאריך", date_from: "מתאריך", date_to: "עד תאריך", search: "חיפוש", view: "תצוגה", station: "תחנה", customer: "לקוח", salesperson: "איש מכירות", mode: "קיבוץ", only_late: "רק באיחור" };
  return Object.entries(args).flatMap(([key, value]): Array<[string, string]> => {
    if (value === null || value === undefined || value === "" || typeof value === "object") return [];
    return [[names[key] ?? fieldLabel(key), typeof value === "boolean" ? (value ? "כן" : "לא") : String(value).slice(0, 80)]];
  });
};

/** Workbook: פירוט → סיכומים → פרטים (§3.7), from the database rows only. */
export function genericWorkbook(table: BuiltTable, spec: GenericTableSpec, meta: { generatedBy?: string | null; sources?: string[]; now?: Date } = {}): XlsxWorkbookSpec {
  const range = [str(spec.args, "from") || str(spec.args, "date_from"), str(spec.args, "to") || str(spec.args, "date_to")].filter(Boolean).join(" – ") || null;
  const details: XlsxDetails = {
    title: table.title,
    range,
    filters: describeArgs(spec.args),
    generatedAt: meta.now ?? new Date(),
    generatedBy: meta.generatedBy ?? null,
    source: meta.sources?.length ? meta.sources.map(aiSourceLabel).join(", ") : "גסטליט / BINA",
    rowCount: table.rows.length,
    caveats: [
      table.caveat,
      table.currency === "mixed" ? "הטבלה כוללת כמה מטבעות; סכומים לא סוכמו בין מטבעות." : null,
      table.rows.length >= AI_TABLE_MAX_ROWS ? `הטבלה מוגבלת ל-${AI_TABLE_MAX_ROWS} שורות. צמצמו טווח או חיפוש.` : null,
      "נבנה מתשובת שאלו; הנתונים נקראים מחדש בכל הורדה.",
    ].filter((line): line is string => Boolean(line)),
  };
  return {
    sheets: [detailSheet("פירוט", table.columns, table.rows, { currency: table.currency }), ...table.summaries],
    details,
  };
}
