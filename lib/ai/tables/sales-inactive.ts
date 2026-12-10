import { runSalesBusinessQuery, type SalesQueryResult } from "@/lib/ai/query/sales-execute";
import { createServiceSupabase } from "@/lib/supabase/client";
import { israelDate } from "@/lib/sales/dates";

/**
 * "אילו לקוחות לא קיבלו פעילות 60 יום" (A3/A4, §0.2(e)): the customers WITHOUT recorded sales activity in the window,
 * never the inverse. Shared by the admin tool (build_sales_activity_table mode inactive_customers) and the sales chat
 * (a manager's team or a rep's own customers), so both answers list the same customers for the same scope.
 */

export type ClientActivityRow = { customer_name: string | null; customer_code: number | null; last_activity_at: string | null; last_invoice_at: string | null; invoice_count: number | null; salesperson: string | null };
export type InactiveCustomerRow = {
  customer_name: string | null;
  last_activity_at: string | null;
  days_since_activity: number | null;
  salesperson: string | null;
  last_invoice_date: string | null;
  invoice_count: number;
  customer_code: number | null;
};

const DAY_MS = 24 * 60 * 60 * 1000;
export const addDaysIso = (day: string, delta: number) => new Date(Date.parse(`${day}T00:00:00Z`) + delta * DAY_MS).toISOString().slice(0, 10);
export const DEFAULT_INACTIVE_DAYS = 60;
export const clampInactiveDays = (value: unknown) => Math.min(730, Math.max(1, Math.floor(Number(value) || DEFAULT_INACTIVE_DAYS)));

/**
 * BINA customers (a BINA customer code) with no recorded sales activity in the last `days` days, today included:
 * never touched first, then the longest quiet. The question's own rows, never the inverse (the active customers).
 */
export function inactiveCustomerRows(clients: ClientActivityRow[], days: number, today: string): InactiveCustomerRow[] {
  const cutoff = addDaysIso(today, -(days - 1));
  const seen = new Set<number>();
  return clients
    .filter((client) => client.customer_code !== null && client.customer_code !== undefined && client.customer_name)
    .filter((client) => !client.last_activity_at || client.last_activity_at.slice(0, 10) < cutoff)
    // One row per customer, whatever the source repeats.
    .filter((client) => (seen.has(client.customer_code as number) ? false : (seen.add(client.customer_code as number), true)))
    .map((client) => ({
      customer_name: client.customer_name,
      last_activity_at: client.last_activity_at ? client.last_activity_at.slice(0, 10) : null,
      days_since_activity: client.last_activity_at ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${client.last_activity_at.slice(0, 10)}T00:00:00Z`)) / DAY_MS) : null,
      salesperson: client.salesperson,
      last_invoice_date: client.last_invoice_at ? client.last_invoice_at.slice(0, 10) : null,
      invoice_count: client.invoice_count ?? 0,
      customer_code: client.customer_code,
    }))
    .sort((a, b) => (a.last_activity_at === null ? -1 : 0) - (b.last_activity_at === null ? -1 : 0) || String(a.last_activity_at ?? "").localeCompare(String(b.last_activity_at ?? "")) || String(a.customer_name).localeCompare(String(b.customer_name), "he"));
}

/* ---------- The question ---------- */

const WORD_NUMBERS: Array<[RegExp, number]> = [
  [/חצי\s+שנה/, 180],
  [/(?:^|[^א-ת])שנה(?=$|[^א-ת])/, 365],
  [/חודשיים/, 60],
  [/שבועיים/, 14],
  [/(?:^|[^א-ת])(?:חודש|החודש האחרון)(?=$|[^א-ת])/, 30],
];

/**
 * The quiet window an inactivity question asks about ("60 יום", "3 חודשים", "חודשיים"), or null when the
 * question is not about customers without activity. A question with no window means the board's 60 days.
 */
export function inactivityDaysFromQuestion(question: string): number | null {
  const text = question.replace(/\s+/g, " ");
  const asksInactive =
    /(?:לא|בלי|ללא|אין)\s+(?:\S+\s+){0,3}?(?:פעילות|קשר|מגע|פנייה|פניה|נגיעה)/.test(text) ||
    /(?:^|[^א-ת])(?:לא\s+(?:דיברנו|נגענו|פנינו|דיברו|חזרנו)|רדומים|רדומ[הות]|לא\s+פעילים|לא\s+פעילות)(?=$|[^א-ת])/.test(text);
  if (!asksInactive || !/לקוח/.test(text)) return null;
  const days = /(\d{1,3})\s*(?:ימים|יום|יממות)/.exec(text);
  if (days) return clampInactiveDays(days[1]);
  const weeks = /(\d{1,2})\s*שבועות/.exec(text);
  if (weeks) return clampInactiveDays(Number(weeks[1]) * 7);
  const months = /(\d{1,2})\s*חודשים/.exec(text);
  if (months) return clampInactiveDays(Number(months[1]) * 30);
  for (const [pattern, value] of WORD_NUMBERS) if (pattern.test(text)) return value;
  return DEFAULT_INACTIVE_DAYS;
}

/** A sales_customers plan the model ran for inactivity (a filter on the last contact or the dormancy bucket). */
export function isInactivityPlan(plan: unknown): boolean {
  if (!plan || typeof plan !== "object") return false;
  const value = plan as { dataset?: unknown; filters?: Array<{ column?: unknown }> };
  return value.dataset === "sales_customers" && Array.isArray(value.filters) && value.filters.some((filter) => ["last_human_contact_at", "days_since_last_human_contact", "dormancy_bucket"].includes(String(filter?.column)));
}

/* ---------- Reading the rows for a sales viewer ---------- */

type Viewer = { id: string; scope: "personal" | "team" };
export type InactiveDeps = {
  query?: (plan: unknown, viewer: Viewer, signal?: AbortSignal) => Promise<SalesQueryResult>;
  invoices?: (codes: number[]) => Promise<ClientActivityRow[]>;
  today?: string;
};

const CUSTOMER_COLUMNS = ["customer_name", "customer_code", "account_manager", "last_human_contact_at"];
const LIMIT = 200;

async function invoiceFacts(codes: number[]): Promise<ClientActivityRow[]> {
  if (!codes.length) return [];
  const { data, error } = await createServiceSupabase()
    .from("mart_sales_client_activity_scoped")
    .select("customer_name,customer_code,last_activity_at,last_invoice_at,invoice_count,salesperson")
    .in("customer_code", codes.slice(0, 1000));
  if (error) return [];
  return (data ?? []) as ClientActivityRow[];
}

/**
 * The viewer's customers (their own, or the team's for a manager) without activity in the window. The customer list
 * comes from the scoped business query (ownership enforced in the database: a rep never sees another rep's
 * customers); invoices are read only for those customer codes. Truncated when either read hit its limit.
 */
export async function fetchInactiveCustomersForViewer(viewer: Viewer, days: number, signal?: AbortSignal, deps: InactiveDeps = {}) {
  const query = deps.query ?? runSalesBusinessQuery;
  const today = deps.today ?? israelDate();
  const cutoff = addDaysIso(today, -(days - 1));
  const base = { dataset: "sales_customers", columns: CUSTOMER_COLUMNS, limit: LIMIT };
  const [never, quiet] = await Promise.all([
    query({ ...base, filters: [{ column: "last_human_contact_at", op: "is_null" }], orderBy: { column: "customer_name", direction: "asc" } }, viewer, signal),
    query({ ...base, filters: [{ column: "last_human_contact_at", op: "lt", value: cutoff }], orderBy: { column: "last_human_contact_at", direction: "asc" } }, viewer, signal),
  ]);
  const customers = [...(Array.isArray(never.rows) ? never.rows : []), ...(Array.isArray(quiet.rows) ? quiet.rows : [])]
    .filter((row): row is Record<string, unknown> => Boolean(row && typeof row === "object"));
  const codes = [...new Set(customers.map((row) => Number(row.customer_code)).filter((code) => Number.isFinite(code) && code > 0))];
  const facts = new Map<number, ClientActivityRow>();
  for (const row of await (deps.invoices ?? invoiceFacts)(codes).catch(() => [])) if (row.customer_code !== null) facts.set(Number(row.customer_code), row);
  const clients: ClientActivityRow[] = customers.map((row) => {
    const code = Number(row.customer_code);
    const fact = Number.isFinite(code) ? facts.get(code) : undefined;
    return {
      customer_name: typeof row.customer_name === "string" ? row.customer_name : null,
      customer_code: Number.isFinite(code) && code > 0 ? code : null,
      last_activity_at: typeof row.last_human_contact_at === "string" ? row.last_human_contact_at : null,
      last_invoice_at: fact?.last_invoice_at ?? null,
      invoice_count: fact?.invoice_count ?? 0,
      salesperson: typeof row.account_manager === "string" ? row.account_manager : null,
    };
  });
  const rows = inactiveCustomerRows(clients, days, today);
  const truncated = [never, quiet].some((result) => result.outputTruncated || result.sourceTruncated || (Array.isArray(result.rows) && result.rows.length >= LIMIT));
  return { rows, truncated, since: cutoff, freshness: [never.freshness, quiet.freshness].filter((value): value is string => Boolean(value)).sort()[0] ?? null };
}

/** The deterministic headline: how many customers, how many never touched (§4.5 A-order: the conclusion first). */
export function inactiveHeadline(rows: InactiveCustomerRow[], days: number, scope: "personal" | "team") {
  const never = rows.filter((row) => !row.last_activity_at).length;
  const whose = scope === "team" ? "לקוחות BINA" : "לקוחות שלך";
  if (!rows.length) return `אין ${whose} בלי פעילות מתועדת ב-${days} הימים האחרונים.`;
  const count = rows.length === 1 ? `לקוח אחד מ${whose === "לקוחות שלך" ? "הלקוחות שלך" : "לקוחות BINA"}` : `${rows.length} ${whose}`;
  const neverPart = never ? (never === rows.length ? ", אף אחד מהם בלי פעילות מתועדת בכלל" : `, ${never === 1 ? "אחד מהם" : `${never} מהם`} בלי פעילות מתועדת בכלל`) : "";
  return `${count} בלי פעילות מתועדת ב-${days} הימים האחרונים${neverPart}.`;
}
