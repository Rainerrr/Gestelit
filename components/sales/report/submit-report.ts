import { createActivity, updateActivity, type ActivityView, type CreateActivityResult } from "@/lib/sales/data/activity";
import { createQuote } from "@/lib/sales/data/quotes";
import { buildCreateInput, buildPatch, buildQuoteInput, type ReportState } from "./report-model";

/**
 * Sends a report (spec §5): the activity POST (outcome + derived fields + resolves_activity_id; the adapter falls back
 * to PATCHing the follow-up on an older server), then, for "שלחתי הצעה" with a number or amount, the quote POST that
 * feeds the 2-day stale-quote reminder. A failed quote never undoes the saved report.
 */

export type SubmitResult = {
  failedAttachments?: string[];
  activity: ActivityView;
  resolved: CreateActivityResult["resolved"];
  /** null = no quote asked; "failed" = the report was saved but the quote was not. */
  quote: "created" | "failed" | null;
};

export async function submitReport(state: ReportState, options: { resolves?: string | null; attachments?: File[]; confirmedId?: string } = {}): Promise<SubmitResult> {
  const result = await createActivity(buildCreateInput(state, options), options.confirmedId);
  const quoteInput = buildQuoteInput(state);
  let quote: SubmitResult["quote"] = null;
  if (quoteInput) {
    quote = await createQuote({ ...quoteInput, note: null }).then(() => "created" as const, () => "failed" as const);
  }
  return { ...result, quote };
}

export async function saveReportEdit(id: string, state: ReportState, original: ActivityView): Promise<ActivityView> {
  return updateActivity(id, buildPatch(state, original));
}

/** Hebrew line for a failed send: specific for file problems, otherwise the spec's sentence. */
export function sendErrorText(code: string | null | undefined) {
  switch (code) {
    case "INVALID_FILE_TYPE": return "סוג הקובץ לא נתמך. הדיווח לא נשמר.";
    case "FILE_TOO_LARGE":
    case "ATTACHMENTS_TOTAL_TOO_LARGE": return "הקבצים גדולים מדי (עד 25MB יחד). הדיווח לא נשמר.";
    case "TOO_MANY_ATTACHMENTS": return "אפשר לצרף עד 5 קבצים. הדיווח לא נשמר.";
    case "SALES_ACTIVITY_NOT_FOUND": return "אפשר לערוך רק דיווחים שרשמת";
    default: return "הדיווח לא נשמר.";
  }
}
