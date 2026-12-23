import type { AiTableArtifact } from "@/lib/ai/tables/types";
import { addDays, israelDate } from "@/lib/sales/dates";
import { dayKey, normalizeQuery } from "@/lib/sales/format";
import type { Hit } from "@/lib/sales/data/search";

/**
 * Pure helpers of "שאלו את הנתונים" (spec §4.10): role-aware suggestion chips and the "פתיחה בטבלה" link.
 * The chat response does not carry its filters, so the link is rebuilt from what it does carry: the activity
 * table it attached (customer column / title), the question's period words, and the answer's date window.
 */

export type AskScope = "personal" | "team";

/** Suggestion chips. The "←" is drawn by the chip, not part of the question sent. */
export function askSuggestions(input: { isManager: boolean; scope: AskScope; customerName?: string | null; jobNo?: number | string | null }): string[] {
  const out: string[] = [];
  if (input.isManager && input.scope === "team") out.push("מי לא דיווח היום?", "הצעות בלי תגובה בצוות");
  if (input.customerName) out.push(`מה רשמתי מול ${input.customerName} החודש?`);
  out.push("אילו הצעות מחכות לתשובה?");
  if (input.jobNo !== null && input.jobNo !== undefined && input.jobNo !== "") out.push(`איפה עבודה ${input.jobNo}?`);
  if (out.length < 3 && !input.customerName && !input.jobNo) {
    out.push("לאילו לקוחות לא חזרתי החודש?", "כמה פגישות היו לי בכל שבוע החודש?");
  }
  return out.slice(0, 4);
}

/* ---------- Period from the question ---------- */

export type LinkPeriod = { period: "today" | "yesterday" | "custom"; from?: string; to?: string };

const MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];

const pad = (n: number) => String(n).padStart(2, "0");
const lastDayOfMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const weekday = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
};
const monthRange = (year: number, month: number) => ({
  from: `${year}-${pad(month)}-01`,
  to: `${year}-${pad(month)}-${pad(lastDayOfMonth(year, month))}`,
});
const clampTo = (to: string, today: string) => (to > today ? today : to);

/** Period words in a Hebrew question → activity period (Israel days). Null when the question names none. */
export function periodFromQuestion(question: string, today = israelDate()): LinkPeriod | null {
  const q = question.replace(/["'׳״]/g, "");
  const [year, month] = today.split("-").map(Number);
  if (q.includes("אתמול")) return { period: "yesterday" };
  if (/שבוע (שעבר|הקודם)/.test(q)) {
    const sunday = addDays(today, -weekday(today) - 7);
    return { period: "custom", from: sunday, to: addDays(sunday, 6) };
  }
  if (q.includes("השבוע")) return { period: "custom", from: addDays(today, -weekday(today)), to: today };
  if (/חודש (שעבר|הקודם)/.test(q)) {
    const prevYear = month === 1 ? year - 1 : year;
    const prevMonth = month === 1 ? 12 : month - 1;
    return { period: "custom", ...monthRange(prevYear, prevMonth) };
  }
  if (q.includes("החודש")) return { period: "custom", from: `${year}-${pad(month)}-01`, to: today };
  const named = MONTHS.findIndex((name) => q.includes(name));
  if (named >= 0) {
    const m = named + 1;
    const y = m > month ? year - 1 : year;
    const range = monthRange(y, m);
    return { period: "custom", from: range.from, to: clampTo(range.to, today) };
  }
  if (q.includes("השנה")) return { period: "custom", from: `${year}-01-01`, to: today };
  if (q.includes("היום")) return { period: "today" };
  return null;
}

/* ---------- The activity table in the answer ---------- */

/** Activity tables from the sales chat download from /api/sales/ai/tables/… */
/** An activity listing from the sales chat (not the inactive-customers table, which is not an activity view). */
export const isActivityTable = (table: AiTableArtifact) => table.downloadUrl.includes("/api/sales/ai/tables/") && table.kind !== "sales_inactive";

const TITLE_SEPARATOR = " · ";

/** Customer named by the table: the single customer in its rows, else the title's "פעילויות שנרשמו · X". */
export function tableCustomer(table: AiTableArtifact): { name: string | null; ambiguous: boolean } {
  const hasColumn = table.columns.some((column) => column.key === "customer_name");
  const names = hasColumn
    ? [...new Set(table.previewRows.map((row) => row.customer_name).filter((value): value is string => typeof value === "string" && value.trim() !== ""))]
    : [];
  const index = table.title.indexOf(TITLE_SEPARATOR);
  const titleName = index >= 0 ? table.title.slice(index + TITLE_SEPARATOR.length).trim() || null : null;
  if (names.length === 1) return { name: names[0], ambiguous: false };
  if (names.length > 1) return { name: null, ambiguous: Boolean(titleName) };
  return { name: titleName, ambiguous: false };
}

/** Israel-day span of the table's rows, when the preview holds every row. */
export function tableDaySpan(table: AiTableArtifact): { from: string; to: string } | null {
  if (table.previewRows.length === 0 || table.previewRows.length < table.totalRows) return null;
  const days = table.previewRows
    .map((row) => (typeof row.event_at === "string" ? dayKey(row.event_at) : ""))
    .filter(Boolean)
    .sort();
  return days.length ? { from: days[0], to: days[days.length - 1] } : null;
}

/** Picks the customer a name refers to: an exact (normalised) name match, else the only hit. */
export function pickCustomer(name: string, hits: Hit[]): Hit | null {
  const key = normalizeQuery(name).toLowerCase();
  const exact = hits.filter((hit) => normalizeQuery(hit.name).toLowerCase() === key);
  if (exact.length === 1) return exact[0];
  return hits.length === 1 ? hits[0] : null;
}

/* ---------- The link ---------- */

export type ActivityLinkInput = {
  question: string;
  scope: AskScope;
  isManager: boolean;
  /** client_ref of the customer the answer is about (resolved, or the page's own customer). */
  clientRef?: string | null;
  /** The answer's window (ISO), used when neither the question nor the rows give a period. */
  dateFrom?: string | null;
  dateTo?: string | null;
  table: AiTableArtifact;
  today?: string;
};

/** /sales/activity?scope=…&client=…&period=…&from_ai=1&q=… (spec §4.10). */
export function activityLinkFor(input: ActivityLinkInput): string {
  const today = input.today ?? israelDate();
  const span = tableDaySpan(input.table);
  const fromWindow = input.dateFrom ? dayKey(input.dateFrom) : "";
  const toWindow = input.dateTo ? dayKey(input.dateTo) : "";
  const period: LinkPeriod = periodFromQuestion(input.question, today)
    ?? (span ? { period: "custom", ...span } : null)
    ?? (fromWindow ? { period: "custom", from: fromWindow, to: toWindow || today } : { period: "custom", from: addDays(today, -89), to: today });

  const params = new URLSearchParams();
  params.set("scope", input.isManager && input.scope === "team" ? "team" : "mine");
  if (input.clientRef) params.set("client", input.clientRef);
  params.set("period", period.period);
  if (period.period === "custom" && period.from) {
    params.set("from", period.from);
    if (period.to) params.set("to", period.to);
  }
  params.set("from_ai", "1");
  params.set("q", input.question.trim().slice(0, 200));
  return `/sales/activity?${params.toString()}`;
}
