import type { SalesEventType, SalesStatus } from "@/lib/data/sales-log-utils";

/**
 * "דיווח מהיר" (B1): one tap sets the activity type, the status and whether contact was made, and supplies a
 * Hebrew sentence so the note requirement is met without typing. Fields the rep fills in explicitly win.
 */
export type SalesQuickOutcome = {
  id: SalesQuickOutcomeId;
  label: string;
  event_type: SalesEventType;
  status: SalesStatus;
  contact_occurred: boolean;
  default_note: string;
  /** A hint for the UI's callback-date chip (days from today); the server never sets a date by itself. */
  suggested_callback_days: number | null;
};

export const SALES_QUICK_OUTCOME_IDS = ["talked", "no_answer", "meeting_set", "quote_sent", "won", "lost"] as const;
export type SalesQuickOutcomeId = (typeof SALES_QUICK_OUTCOME_IDS)[number];

export const SALES_QUICK_OUTCOMES: readonly SalesQuickOutcome[] = [
  {
    id: "talked", label: "דיברתי", event_type: "call", status: "open", contact_occurred: true,
    default_note: "שוחחתי עם הלקוח.", suggested_callback_days: null,
  },
  {
    id: "no_answer", label: "לא ענה", event_type: "call", status: "follow_up", contact_occurred: false,
    default_note: "התקשרתי ללקוח ולא היה מענה. צריך לחזור אליו.", suggested_callback_days: 1,
  },
  {
    id: "meeting_set", label: "נקבעה פגישה", event_type: "meeting", status: "follow_up", contact_occurred: true,
    default_note: "נקבעה פגישה עם הלקוח.", suggested_callback_days: null,
  },
  {
    id: "quote_sent", label: "שלחתי הצעה", event_type: "email", status: "follow_up", contact_occurred: true,
    default_note: "נשלחה הצעת מחיר ללקוח. צריך לבדוק תגובה.", suggested_callback_days: 3,
  },
  {
    id: "won", label: "סגרתי", event_type: "sale", status: "won", contact_occurred: true,
    default_note: "העסקה נסגרה.", suggested_callback_days: null,
  },
  {
    id: "lost", label: "לא נסגר", event_type: "sale", status: "lost", contact_occurred: true,
    default_note: "העסקה לא נסגרה.", suggested_callback_days: null,
  },
];

export function isSalesQuickOutcomeId(value: unknown): value is SalesQuickOutcomeId {
  return typeof value === "string" && (SALES_QUICK_OUTCOME_IDS as readonly string[]).includes(value);
}

export function getSalesQuickOutcome(id: unknown): SalesQuickOutcome | null {
  return SALES_QUICK_OUTCOMES.find((outcome) => outcome.id === id) ?? null;
}

type QuickFields = {
  event_type?: unknown;
  status?: unknown;
  contact_occurred?: unknown;
  raw_note?: unknown;
};

const blank = (value: unknown) => value === undefined || value === null || (typeof value === "string" && !value.trim());

/**
 * Fills the fields a preset sets. A field the rep sent explicitly is kept (e.g. "דיברתי" logged as a meeting);
 * an empty note becomes the preset sentence. Unknown ids throw SALES_QUICK_OUTCOME_INVALID.
 */
export function applySalesQuickOutcome<T extends QuickFields>(input: T, outcomeId: unknown): T & { quick_outcome: SalesQuickOutcomeId | null } {
  if (blank(outcomeId)) return { ...input, quick_outcome: null };
  const outcome = getSalesQuickOutcome(outcomeId);
  if (!outcome) throw new Error("SALES_QUICK_OUTCOME_INVALID");
  return {
    ...input,
    event_type: blank(input.event_type) ? outcome.event_type : input.event_type,
    status: blank(input.status) ? outcome.status : input.status,
    contact_occurred: typeof input.contact_occurred === "boolean" ? input.contact_occurred : outcome.contact_occurred,
    raw_note: blank(input.raw_note) ? outcome.default_note : input.raw_note,
    quick_outcome: outcome.id,
  };
}

/**
 * The outcome an activity row counts under in the activity report (filter and summary.byOutcome):
 * the deal status wins (won / lost, so older rows without a preset still count), otherwise the preset id stored
 * in metadata.quickOutcome; rows with neither have no outcome (null). SQL twin: the `outcome` filter in
 * lib/data/sales-activity-feed.ts (status for won/lost, metadata->>quickOutcome for the rest).
 */
export function salesActivityOutcome(row: { status?: unknown; quick_outcome?: unknown }): SalesQuickOutcomeId | null {
  if (row.status === "won") return "won";
  if (row.status === "lost") return "lost";
  if (isSalesQuickOutcomeId(row.quick_outcome) && row.quick_outcome !== "won" && row.quick_outcome !== "lost") return row.quick_outcome;
  return null;
}
