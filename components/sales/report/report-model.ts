import { addDays, israelDate } from "@/lib/sales/dates";
import {
  isChannelType,
  OUTCOMES,
  type ChannelType,
  type OutcomeKey,
  type StatusKey,
} from "@/lib/sales/labels";
import type { ActivityPatch, ActivityView, CreateActivityInput } from "@/lib/sales/data/activity";
import type { CreateQuoteInput } from "@/lib/sales/data/quotes";
import type { Hit } from "@/lib/sales/data/search";

/**
 * Pure model of the quick report (spec §4.4, §5). The form keeps one ReportState; everything the server receives
 * is derived here, so the outcome mapping lives in one place and is unit-tested.
 */

/** Which chip set the follow-up date: days from today, the next Sunday, or a picked date. */
export type FollowUpChoice = "1" | "2" | "3" | "7" | "sunday" | "date";

export type ReportState = {
  customer: Hit | null;
  /** call | meeting | email; a legacy type (sale, lead, follow_up) only when editing an old row. */
  type: string;
  outcome: OutcomeKey | null;
  note: string;
  /** False while the note is empty or holds the preset sentence the outcome wrote. */
  noteTouched: boolean;
  /** YYYY-MM-DD: callback (מתי לחזור) or meeting date (מועד הפגישה). */
  followUpDate: string | null;
  followUpChoice: FollowUpChoice | null;
  /** The date came from the outcome's inline field (cleared when the outcome changes), not from פרטים נוספים. */
  followUpFromOutcome: boolean;
  quoteNo: string;
  quoteAmount: string;
  dealValue: string;
  lostReason: string | null;
  contactPerson: string;
  contactReason: string | null;
  nextAction: string;
  estimatedValue: string;
  /** datetime-local value ("2026-12-09T10:42"); null = now. */
  occurredAt: string | null;
  /** Edit mode: status picked in the StatusPill menu wins over the derived one. */
  statusOverride: StatusKey | null;
  /** Transcript text was added (source "voice"). */
  usedVoice: boolean;
};

export const LAST_TYPE_KEY = "gestelit:sales:report-last-type";

export function emptyReport(type: string = "call"): ReportState {
  return {
    customer: null,
    type: isChannelType(type) ? type : "call",
    outcome: null,
    note: "",
    noteTouched: false,
    followUpDate: null,
    followUpChoice: null,
    followUpFromOutcome: false,
    quoteNo: "",
    quoteAmount: "",
    dealValue: "",
    lostReason: null,
    contactPerson: "",
    contactReason: null,
    nextAction: "",
    estimatedValue: "",
    occurredAt: null,
    statusOverride: null,
    usedVoice: false,
  };
}

const channelOf = (type: string): ChannelType => (isChannelType(type) ? type : "call");

/* ---------- Dates ---------- */

/** Israel weekday of a YYYY-MM-DD (0 = Sunday). */
export const weekdayOf = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();

/** Next Sunday after today (a week from today when today is Sunday). */
export function nextSunday(today = israelDate()) {
  const diff = (7 - weekdayOf(today)) % 7 || 7;
  return addDays(today, diff);
}

export function followUpDateFor(choice: FollowUpChoice, today = israelDate(), picked: string | null = null): string | null {
  if (choice === "date") return picked;
  if (choice === "sunday") return nextSunday(today);
  return addDays(today, Number(choice));
}

/** "10.12" */
const dayMonth = (day: string) => {
  const [, m, d] = day.split("-").map(Number);
  return `${d}.${m}`;
};

const WEEKDAY_LETTERS = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש׳"];

/** "מחר" · "ביום א׳" (within 6 days) · "ב-20.12". */
export function dayPhrase(day: string, today = israelDate()) {
  const diff = Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (diff === 0) return "היום";
  if (diff === 1) return "מחר";
  if (diff > 1 && diff < 7) return `ביום ${WEEKDAY_LETTERS[weekdayOf(day)]}`;
  return `ב-${dayMonth(day)}`;
}

/* ---------- Outcome ---------- */

/** Outcomes whose inline field sets the follow-up date (מתי לחזור / מועד הפגישה). */
export const OUTCOME_DATE_FIELDS: readonly OutcomeKey[] = ["no_answer", "meeting_set", "quote_sent"];

/** The preset sentence for an outcome; the meeting sentence names the date once it is set. */
export function presetNoteFor(outcome: OutcomeKey | null, type: string, meetingDate: string | null = null) {
  if (!outcome) return "";
  const text = OUTCOMES[outcome].presetNote[channelOf(type)];
  if (!text.includes("{מועד}")) return text;
  return meetingDate ? text.replace("{מועד}", dayMonth(meetingDate)) : "נקבעה פגישה.";
}

/** Rewrites the note only while it is untouched (empty or the preset). */
function withPreset(state: ReportState): ReportState {
  if (state.noteTouched) return state;
  return { ...state, note: presetNoteFor(state.outcome, state.type, state.followUpDate) };
}

/**
 * One tap on an outcome (§5): sets the outcome, the preset note (only if untouched) and pre-fills its inline
 * field (לא ענה → מחר, שלחתי הצעה → 2 ימים). Tapping the selected outcome again clears it.
 */
export function applyOutcome(state: ReportState, outcome: OutcomeKey, today = israelDate()): ReportState {
  const next: OutcomeKey | null = state.outcome === outcome ? null : outcome;
  let result: ReportState = { ...state, outcome: next, lostReason: next === "lost" ? state.lostReason : null };
  // A date the previous outcome's inline field set goes away with it; a date from פרטים נוספים stays.
  if (state.followUpFromOutcome) result = { ...result, followUpDate: null, followUpChoice: null, followUpFromOutcome: false };
  const days = next ? OUTCOMES[next].defaultCallbackDays : null;
  if (days !== null && !(result.followUpDate && !result.followUpFromOutcome)) {
    const choice = String(days) as FollowUpChoice;
    result = { ...result, followUpChoice: choice, followUpDate: followUpDateFor(choice, today), followUpFromOutcome: true };
  }
  return withPreset(result);
}

export function setType(state: ReportState, type: string): ReportState {
  return withPreset({ ...state, type });
}

export function setFollowUp(state: ReportState, choice: FollowUpChoice | null, date: string | null, fromOutcome: boolean): ReportState {
  const next = { ...state, followUpChoice: choice, followUpDate: choice ? date : null, followUpFromOutcome: choice ? fromOutcome : false };
  return withPreset(next);
}

export function setNote(state: ReportState, note: string): ReportState {
  return { ...state, note, noteTouched: note.trim() !== "" && note !== presetNoteFor(state.outcome, state.type, state.followUpDate) };
}

/** Appends a transcript (voice) to the note; the note then counts as written by the rep. */
export function appendTranscript(state: ReportState, text: string): ReportState {
  const clean = text.trim();
  if (!clean) return state;
  const note = state.note.trim() ? `${state.note.trimEnd()}\n${clean}` : clean;
  return { ...state, note, noteTouched: true, usedVoice: true };
}

/* ---------- Derived values ---------- */

export type MissingStep = "customer" | "what" | null;

export function missingStep(state: ReportState): MissingStep {
  if (!state.customer) return "customer";
  if (!state.outcome && !state.note.trim()) return "what";
  return null;
}

/** The send button names what is missing (§0.5). */
export function sendLabel(state: ReportState, mode: "create" | "edit" = "create") {
  const missing = missingStep(state);
  if (missing === "customer") return "בחרו לקוח";
  if (missing === "what") return "בחרו מה קרה או כתבו הערה";
  return mode === "edit" ? "שמירת שינויים" : "שלח דיווח";
}

/**
 * Status (§5): won/lost stay (a date on a closed deal is only a reminder, and won/lost is what the activity report
 * counts); otherwise any date ⇒ follow_up; otherwise the outcome's status; שלחתי הצעה with the callback cleared ⇒
 * open; no outcome ⇒ open.
 */
export function derivedStatus(state: ReportState): StatusKey {
  if (state.statusOverride) return state.statusOverride;
  if (state.outcome === "won" || state.outcome === "lost") return state.outcome;
  if (state.followUpDate) return "follow_up";
  if (state.outcome === "quote_sent") return "open";
  if (state.outcome) return OUTCOMES[state.outcome].status;
  return "open";
}

export function derivedContactOccurred(state: ReportState): boolean {
  if (!state.outcome) return true;
  return OUTCOMES[state.outcome].contactOccurred[channelOf(state.type)];
}

/** The note as saved: the preset when empty, plus the lost reason. */
export function finalNote(state: ReportState) {
  let note = state.note.trim() || presetNoteFor(state.outcome, state.type, state.followUpDate);
  if (state.outcome === "lost" && state.lostReason) note = `${note} סיבה: ${state.lostReason}.`.trim();
  return note;
}

const money = (value: string) => {
  const clean = value.replace(/[,\s₪]/g, "");
  if (!clean) return null;
  const n = Number(clean);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/** datetime-local ("2026-12-09T10:42", device time) → ISO instant; null stays null (server = now). */
export function occurredAtIso(value: string | null) {
  if (!value) return null;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

/** ISO instant → datetime-local in device time. */
export function toLocalInput(iso: string | null | undefined) {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const local = new Date(at.getTime() - at.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

/** True when the quote fields apply: שלחתי הצעה on the rep's own customer (the quotes API takes own customers only). */
export const quoteFieldsVisible = (state: ReportState) => state.outcome === "quote_sent" && Boolean(state.customer?.is_mine);

export function buildCreateInput(state: ReportState, options: { resolves?: string | null; attachments?: File[] } = {}): CreateActivityInput {
  if (!state.customer) throw new Error("CUSTOMER_REQUIRED");
  const metadata: Record<string, unknown> = {};
  if (state.outcome === "lost" && state.lostReason) metadata.lostReason = state.lostReason;
  return {
    clientRef: state.customer.client_ref,
    customerName: state.customer.name,
    type: state.type,
    outcome: state.outcome,
    status: derivedStatus(state),
    contactOccurred: derivedContactOccurred(state),
    note: finalNote(state),
    followUpDate: state.followUpDate,
    contactReason: state.contactReason,
    nextAction: state.nextAction.trim() || null,
    closedValue: state.outcome === "won" ? money(state.dealValue) : null,
    estimatedValue: money(state.estimatedValue),
    occurredAt: occurredAtIso(state.occurredAt),
    contactPerson: state.contactPerson.trim() || null,
    source: state.usedVoice ? "voice" : "manual",
    metadata: Object.keys(metadata).length ? metadata : null,
    resolvesActivityId: options.resolves || null,
    attachments: options.attachments ?? [],
  };
}

/** A quote to create after the activity (§5 slot 4): only when a number or an amount was typed. */
export function buildQuoteInput(state: ReportState): CreateQuoteInput | null {
  if (!state.customer || !quoteFieldsVisible(state)) return null;
  const quoteNo = state.quoteNo.trim();
  const amount = money(state.quoteAmount);
  if (!quoteNo && amount === null) return null;
  return { clientRef: state.customer.client_ref, quoteNo: quoteNo || null, amount, currency: "ILS" };
}

/** Edit mode: the form's fields as a PATCH (the API takes no outcome preset on PATCH). */
export function buildPatch(state: ReportState, original: ActivityView): ActivityPatch {
  const patch: ActivityPatch = {
    type: state.type,
    status: derivedStatus(state),
    contactOccurred: derivedContactOccurred(state),
    note: finalNote(state),
    followUpDate: state.followUpDate,
    contactReason: state.contactReason,
    nextAction: state.nextAction.trim() || null,
    estimatedValue: money(state.estimatedValue),
    contactPerson: state.contactPerson.trim() || null,
  };
  if (state.outcome === "won") patch.closedValue = money(state.dealValue);
  const occurred = occurredAtIso(state.occurredAt);
  if (occurred && occurred !== new Date(original.at).toISOString()) patch.occurredAt = occurred;
  if (state.customer && state.customer.client_ref !== original.clientRef) patch.clientRef = state.customer.client_ref;
  return patch;
}

/** Edit mode: the form state for a row the viewer logged. */
export function reportFromActivity(row: ActivityView): ReportState {
  const choice: FollowUpChoice | null = row.callbackDate ? "date" : null;
  return {
    ...emptyReport(),
    customer: row.clientRef
      ? {
        client_ref: row.clientRef, name: row.customerName, code: row.customerCode, local_client_id: row.localClientId,
        group: row.customerGroup, owner_id: row.ownerId, owner_name: row.ownerName, is_mine: row.isOwnCustomer ?? false,
      }
      : null,
    type: row.type,
    outcome: row.outcome,
    note: row.note,
    noteTouched: true,
    followUpDate: row.callbackDate,
    followUpChoice: choice,
    contactPerson: row.contactPerson ?? "",
    contactReason: row.contactReason,
    nextAction: row.nextStep ?? "",
    estimatedValue: row.estimatedRevenue !== null ? String(row.estimatedRevenue) : "",
    dealValue: row.actualRevenue !== null ? String(row.actualRevenue) : "",
    occurredAt: toLocalInput(row.at),
    statusOverride: null,
  };
}

/** Fields that make the form dirty (customer compared by ref). */
export function dirtyKey(state: ReportState) {
  const { customer, noteTouched, followUpFromOutcome, usedVoice, ...rest } = state;
  void noteTouched;
  void followUpFromOutcome;
  void usedVoice;
  return JSON.stringify({ ...rest, customer: customer?.client_ref ?? null });
}

/* ---------- Draft (per customer, localStorage) ---------- */

export type ReportDraft = Omit<ReportState, "customer"> & { savedAt: number };

export function toDraft(state: ReportState): ReportDraft {
  const { customer, ...rest } = state;
  void customer;
  return { ...rest, savedAt: Date.now() };
}

export function fromDraft(draft: ReportDraft, customer: Hit): ReportState {
  const { savedAt, ...rest } = draft;
  void savedAt;
  return { ...emptyReport(), ...rest, customer };
}

/** A draft worth restoring: something besides the customer was filled. */
export function hasContent(state: Omit<ReportState, "customer">) {
  return Boolean(
    state.outcome || state.note.trim() || state.followUpDate || state.quoteNo.trim() || state.quoteAmount.trim()
    || state.dealValue.trim() || state.contactPerson.trim() || state.contactReason || state.nextAction.trim()
    || state.estimatedValue.trim(),
  );
}
