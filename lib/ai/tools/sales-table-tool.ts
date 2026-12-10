import type { AiToolExtension } from "@/lib/ai/tools/registry";
import type { AiToolResult } from "@/lib/ai/tools/bina-tools";
import { validateSalesAnalyticsPlan, type SalesAnalyticsPlan } from "@/lib/ai/query/plan";
import { runSalesAnalyticsQuery } from "@/lib/ai/query/sales-execute";
import { fetchSalesBoardRows, lastDays } from "@/lib/ai/tables/sales-activity-table";
import type { PortalRole } from "@/lib/auth/portal-policy";
import { createServiceSupabase } from "@/lib/supabase/client";
import { israelDate } from "@/lib/sales/dates";
import { addDaysIso, clampInactiveDays, inactiveCustomerRows, type ClientActivityRow } from "@/lib/ai/tables/sales-inactive";

/**
 * build_sales_activity_table (admin spec §4.4/§4.6, "טבלת פעילות לפי איש מכירות + אקסל"): sales activity for the
 * whole team, read through the same closed plan and RPC as the sales chat, with the TEAM scope of the signed-in
 * admin (the RPC enforces sales_team_view). Grouped modes are counted in the database, so totals cover every
 * activity (no 50-row input cap) and match the sales dashboard for the same period.
 */
export const SALES_TABLE_MODES = ["list", "by_salesperson", "by_salesperson_type", "by_customer", "inactive_customers"] as const;
type Mode = Exclude<(typeof SALES_TABLE_MODES)[number], "inactive_customers">;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export function salesActivityPlan(args: Record<string, unknown>): { mode: Mode; plan: SalesAnalyticsPlan } {
  const mode: Mode = (SALES_TABLE_MODES as readonly string[]).includes(String(args.mode)) ? (args.mode as Mode) : "by_salesperson";
  const filters: NonNullable<SalesAnalyticsPlan["filters"]> = [];
  if (typeof args.from === "string" && ISO_DAY.test(args.from)) filters.push({ column: "event_at", op: "gte", value: args.from });
  if (typeof args.to === "string" && ISO_DAY.test(args.to)) filters.push({ column: "event_at", op: "lte", value: `${args.to}T23:59:59` });
  for (const [arg, column] of [["customer", "customer_name"], ["salesperson", "salesperson"]] as const) {
    const value = typeof args[arg] === "string" ? (args[arg] as string).trim().slice(0, 80) : "";
    if (value) filters.push({ column, op: "contains", value });
  }
  if (typeof args.event_type === "string" && ["meeting", "call", "lead", "sale", "follow_up", "email"].includes(args.event_type)) filters.push({ column: "event_type", op: "eq", value: args.event_type });
  const base = { dataset: "sales_activity" as const, ...(filters.length ? { filters } : {}) };
  const raw =
    mode === "list"
      ? { ...base, columns: ["event_at", "salesperson", "customer_name", "event_type", "status", "raw_note", "next_action_date"], orderBy: { column: "event_at", direction: "desc" }, limit: 200 }
      : {
          ...base,
          groupBy: mode === "by_salesperson" ? ["salesperson"] : mode === "by_customer" ? ["customer_name"] : ["salesperson", "event_type"],
          measures: [{ op: "count" }],
          orderBy: { column: "m0", direction: "desc" },
          limit: 200,
        };
  return { mode, plan: validateSalesAnalyticsPlan(raw) };
}

/**
 * by_salesperson without other filters = the team board for the period (§6.10, A4): the same rows and columns as
 * /sales/team (calls, meetings, emails, outcomes, win %, invoiced, overdue), from the board's own query, so the
 * totals equal the board for the same days. Admin only here (the portal admin always holds the team view).
 */
const boardRange = (args: Record<string, unknown>) => {
  const iso = (value: unknown) => (typeof value === "string" && ISO_DAY.test(value) ? value : null);
  const fallback = lastDays(30);
  const from = iso(args.from) ?? fallback.from;
  const to = iso(args.to) ?? fallback.to;
  return from <= to ? { from, to } : null;
};

export { inactiveCustomerRows, type ClientActivityRow };

async function fetchClientActivity(): Promise<ClientActivityRow[]> {
  const { data, error } = await createServiceSupabase()
    .from("mart_sales_client_activity_scoped")
    .select("customer_name,customer_code,last_activity_at,last_invoice_at,invoice_count,salesperson")
    .limit(5000);
  if (error) throw new Error("SALES_CLIENTS_UNAVAILABLE");
  return (data ?? []) as ClientActivityRow[];
}

export async function runSalesActivityTableTool(args: Record<string, unknown>, context?: { identity?: string; signal?: AbortSignal; role?: PortalRole }, loadClients: () => Promise<ClientActivityRow[]> = fetchClientActivity): Promise<AiToolResult> {
  const name = "build_sales_activity_table";
  if (!context?.identity) throw new Error("AI_TABLE_OWNER_REQUIRED");
  if (args.mode === "inactive_customers") {
    if (context.role !== "admin") return { name, data: { error: "SALES_TEAM_SCOPE_MISSING", hint: "This account has no sales team view; say so in one line." }, rowCount: 0, sources: [] };
    const days = clampInactiveDays(args.days);
    const today = israelDate();
    const rows = inactiveCustomerRows(await loadClients(), days, today);
    return {
      name,
      data: { mode: "inactive_customers", days, since: addDaysIso(today, -(days - 1)), rows, inactiveCustomers: rows.length, neverTouched: rows.filter((row) => !row.last_activity_at).length, note: "The user sees these customers as a table. Headline = how many BINA customers had no recorded activity in the window and how many were never touched; never list the customers in text. Recorded Gestelit sales activity only; BINA contact history is not connected." },
      rowCount: rows.length,
      sources: ["mart_sales_client_activity"],
      freshness: null,
    };
  }
  const { mode, plan } = salesActivityPlan(args);
  const range = boardRange(args);
  if (mode === "by_salesperson" && context.role === "admin" && range && !args.customer && !args.salesperson && !args.event_type) {
    const board = await fetchSalesBoardRows(context.identity, range);
    return {
      name,
      data: { mode, range: board.range, rows: board.rows, totalActivities: board.total, truncated: !board.complete, scope: "team", note: "The team board per rep for these days (same numbers as /sales/team). Recorded Gestelit sales activity only; BINA contact history is not connected." },
      rowCount: board.rows.length,
      sources: ["mart_sales_activity_scoped"],
      freshness: null,
    };
  }
  let result;
  try {
    result = await runSalesAnalyticsQuery(plan, { id: context.identity, scope: "team" }, context.signal);
  } catch (error) {
    if (error instanceof Error && error.message === "SALES_AI_QUERY_FORBIDDEN")
      return { name, data: { error: "SALES_TEAM_SCOPE_MISSING", hint: "This account has no sales team view; say so in one line." }, rowCount: 0, sources: [] };
    throw error;
  }
  const rows = (Array.isArray(result.rows) ? result.rows : []).filter((row): row is Record<string, unknown> => Boolean(row && typeof row === "object"))
    .map((row) => {
      if (mode === "list") return row;
      const { m0, ...keys } = row;
      return { ...keys, count: typeof m0 === "number" ? m0 : Number(m0) || 0 };
    });
  const total = mode === "list" ? rows.length : rows.reduce((sum, row) => sum + Number(row.count ?? 0), 0);
  return {
    name,
    data: { mode, rows, totalActivities: total, truncated: Boolean(result.outputTruncated || result.sourceTruncated), scope: "team", note: "Recorded Gestelit sales activity only; BINA contact history is not connected." },
    rowCount: rows.length,
    sources: ["mart_sales_activity_scoped"],
    freshness: null,
  };
}

export const salesActivityTableTool: AiToolExtension = {
  definition: {
    type: "function",
    name: "build_sales_activity_table",
    description: [
      "Sales activity of the whole sales team (recorded in Gestelit) as a table with an Excel file. mode:",
      "by_salesperson = the team board per salesperson (activities, calls, meetings, emails, meetings set, quotes, won/lost, win %, invoiced, overdue follow-ups; the same numbers as the sales team board for the same days; default the last 30 days including today);",
      "by_salesperson_type = per salesperson × activity type; by_customer = per customer WITH activity; list = the activity rows (up to 200, newest first);",
      "inactive_customers = BINA customers WITHOUT any recorded activity in the last `days` days (default 60), never touched first: use it for לקוחות בלי פעילות / לא קיבלו פעילות / רדומים, never by_customer (that lists the active ones).",
      "Filters: from/to (YYYY-MM-DD on the activity date), customer, salesperson, event_type (meeting|call|lead|sale|follow_up|email).",
      "The user sees the rows; state the total and the leader, never list rows.",
    ].join(" "),
    parameters: {
      type: "object",
      properties: {
        mode: { type: "string", enum: [...SALES_TABLE_MODES] },
        days: { type: "number", description: "inactive_customers: the quiet window in days (default 60)" },
        from: { type: "string", description: "YYYY-MM-DD" },
        to: { type: "string", description: "YYYY-MM-DD" },
        customer: { type: "string" },
        salesperson: { type: "string" },
        event_type: { type: "string", enum: ["meeting", "call", "lead", "sale", "follow_up", "email"] },
      },
      required: ["mode"],
      additionalProperties: false,
    },
  },
  run: (args, context) => runSalesActivityTableTool(args, context),
};
