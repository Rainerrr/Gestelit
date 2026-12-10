/**
 * Single source for every sales label in the UI (spec 2026-12-09 §3.2).
 * Singular nouns only. Views import from here; nothing else defines Hebrew labels for these enums.
 */

export type Tone = "neutral" | "primary" | "danger" | "warning" | "success" | "info";

/* ---------- Activity type (channel) ---------- */

export type EventTypeKey = "call" | "meeting" | "email" | "follow_up" | "sale" | "lead";
/** The three channels a rep picks today; the rest are legacy and only rendered. */
export const CHANNEL_TYPES = ["call", "meeting", "email"] as const;
export type ChannelType = (typeof CHANNEL_TYPES)[number];

export const EVENT_TYPES: Record<EventTypeKey, { label: string; legacy: boolean }> = {
  call: { label: "שיחה", legacy: false },
  meeting: { label: "פגישה", legacy: false },
  email: { label: "מייל", legacy: false },
  follow_up: { label: "חזרה", legacy: true },
  sale: { label: "מכירה", legacy: true },
  lead: { label: "ליד", legacy: true },
};

export function eventTypeLabel(type: string | null | undefined) {
  return (type && EVENT_TYPES[type as EventTypeKey]?.label) || "פעילות";
}

/**
 * Touch labels from the backend ("פולואפ 1", BINA's touch-sequence wording) in the sales UI's words: the follow-up
 * type is "חזרה" everywhere (spec §4.5), so "פולואפ 1" → "חזרה 1". Other labels pass through unchanged.
 */
export function touchLabelText(label: string | null | undefined): string | null {
  if (!label) return null;
  return label.replace(/^פולואפ(?=\s|$)/, EVENT_TYPES.follow_up.label);
}

export function isChannelType(value: unknown): value is ChannelType {
  return typeof value === "string" && (CHANNEL_TYPES as readonly string[]).includes(value);
}

/* ---------- Status ---------- */

export type StatusKey = "new" | "open" | "follow_up" | "won" | "lost" | "done";
export const STATUS_KEYS: readonly StatusKey[] = ["new", "open", "follow_up", "won", "lost", "done"];
export const STATUS: Record<StatusKey, { label: string; tone: Tone }> = {
  new: { label: "חדש", tone: "info" },
  open: { label: "פתוח", tone: "neutral" },
  follow_up: { label: "לחזור", tone: "warning" },
  won: { label: "נסגר", tone: "success" },
  lost: { label: "לא נסגר", tone: "neutral" },
  done: { label: "טופל", tone: "neutral" },
};

export function statusLabel(status: string | null | undefined) {
  return (status && STATUS[status as StatusKey]?.label) || "—";
}

/* ---------- Outcomes (six fixed slots, §5) ---------- */

export type OutcomeKey = "talked" | "no_answer" | "meeting_set" | "quote_sent" | "won" | "lost";
export const OUTCOME_KEYS: readonly OutcomeKey[] = ["talked", "no_answer", "meeting_set", "quote_sent", "won", "lost"];

export type OutcomeInlineField = "none" | "callback" | "meeting_time" | "quote" | "deal_value" | "lost_reason";

export type OutcomeDef = {
  key: OutcomeKey;
  /** Slot 1..6, never moves. */
  slot: number;
  label: Record<ChannelType, string>;
  status: StatusKey;
  contactOccurred: Record<ChannelType, boolean>;
  presetNote: Record<ChannelType, string>;
  inlineField: OutcomeInlineField;
  /** Callback chip preselected when the outcome is picked (days from today). */
  defaultCallbackDays: number | null;
  /** Tone of the outcome pill. */
  tone: Tone;
};

const same = <T,>(value: T): Record<ChannelType, T> => ({ call: value, meeting: value, email: value });

export const OUTCOMES: Record<OutcomeKey, OutcomeDef> = {
  talked: {
    key: "talked", slot: 1, status: "open", inlineField: "none", defaultCallbackDays: null, tone: "neutral",
    label: { call: "דיברתי", meeting: "נפגשנו", email: "שלחתי מייל" },
    contactOccurred: same(true),
    presetNote: { call: "שוחחתי עם הלקוח.", meeting: "נפגשתי עם הלקוח.", email: "נשלח מייל ללקוח." },
  },
  no_answer: {
    key: "no_answer", slot: 2, status: "follow_up", inlineField: "callback", defaultCallbackDays: 1, tone: "warning",
    label: { call: "לא ענה", meeting: "לא התקיימה", email: "לא ענה" },
    contactOccurred: same(false),
    presetNote: same("ניסיתי להשיג, לא ענה."),
  },
  meeting_set: {
    key: "meeting_set", slot: 3, status: "follow_up", inlineField: "meeting_time", defaultCallbackDays: null, tone: "primary",
    label: { call: "נקבעה פגישה", meeting: "נקבעה פגישת המשך", email: "נקבעה פגישה" },
    contactOccurred: { call: true, meeting: true, email: false },
    presetNote: same("נקבעה פגישה ל-{מועד}."),
  },
  quote_sent: {
    key: "quote_sent", slot: 4, status: "follow_up", inlineField: "quote", defaultCallbackDays: 2, tone: "info",
    label: same("שלחתי הצעה"),
    contactOccurred: same(true),
    presetNote: same("נשלחה הצעת מחיר."),
  },
  won: {
    key: "won", slot: 5, status: "won", inlineField: "deal_value", defaultCallbackDays: null, tone: "success",
    label: same("סגרתי"),
    contactOccurred: same(true),
    presetNote: same("הלקוח אישר. נכנסה עבודה."),
  },
  lost: {
    key: "lost", slot: 6, status: "lost", inlineField: "lost_reason", defaultCallbackDays: null, tone: "neutral",
    label: same("לא נסגר"),
    contactOccurred: same(true),
    presetNote: same("העסקה לא נסגרה."),
  },
};

export function isOutcomeKey(value: unknown): value is OutcomeKey {
  return typeof value === "string" && (OUTCOME_KEYS as readonly string[]).includes(value);
}

/** Outcome label for a type; legacy types use the call wording. */
export function outcomeLabel(outcome: OutcomeKey, type?: string | null) {
  const channel: ChannelType = isChannelType(type) ? type : "call";
  return OUTCOMES[outcome].label[channel];
}

/** Activity KPI / table label for an outcome when no type is in context ("פגישות שנקבעו" etc.). */
export const OUTCOME_KPI_LABELS: Record<OutcomeKey, string> = {
  talked: "שיחות שהתקיימו",
  no_answer: "לא ענה",
  meeting_set: "פגישות שנקבעו",
  quote_sent: "הצעות שנשלחו",
  won: "נסגרו",
  lost: "לא נסגרו",
};

/* ---------- Reasons ---------- */

export const CONTACT_REASONS = ["מעקב עבודה", "הצעת מחיר", "תלונה", "גבייה", "היכרות", "אחר"] as const;
export const LOST_REASONS = ["מחיר", "זמנים", "ספק אחר", "אחר"] as const;

/* ---------- Periods ---------- */

export type Period = "today" | "yesterday" | "week" | "month" | "90d" | "quarter" | "year" | "custom";
export const PERIODS: Record<Period, string> = {
  today: "היום",
  yesterday: "אתמול",
  week: "שבוע",
  month: "חודש",
  "90d": "90 יום",
  quarter: "רבעון",
  year: "שנה",
  custom: "טווח…",
};
export const DEFAULT_PERIOD_PRESETS: readonly Period[] = ["today", "yesterday", "week", "month", "90d", "year", "custom"];
export const TEAM_PERIOD_PRESETS: readonly Period[] = ["today", "yesterday", "week", "month", "quarter", "custom"];

export function isPeriod(value: unknown): value is Period {
  return typeof value === "string" && value in PERIODS;
}

/* ---------- Activity scopes ---------- */

/** URL values (spec §2.2). The adapter maps "my-customers" to the API's "my_customers". */
export type ActivityScope = "team" | "my-customers" | "mine";
export const SCOPES: Record<ActivityScope, string> = {
  team: "הצוות",
  "my-customers": "הלקוחות שלי",
  mine: "רשמתי אני",
};
/** Decision §9: a rep's activity view defaults to every entry on their own customers. */
export const REP_DEFAULT_ACTIVITY_SCOPE: ActivityScope = "my-customers";
export const MANAGER_DEFAULT_ACTIVITY_SCOPE: ActivityScope = "team";

/** Scope options in display order (start → end) for the viewer. Reps never get "team". */
export function activityScopeOptions(isManager: boolean): { value: ActivityScope; label: string }[] {
  const keys: ActivityScope[] = isManager ? ["team", "my-customers", "mine"] : ["my-customers", "mine"];
  return keys.map((value) => ({ value, label: SCOPES[value] }));
}

export function isActivityScope(value: unknown): value is ActivityScope {
  return value === "team" || value === "my-customers" || value === "mine";
}

/* ---------- Customers ---------- */

/** A customer with no logged contact: the one wording for the list cell, the phone row, the KPI and the dormancy chip. */
export const NEVER_CONTACTED_LABEL = "בלי קשר מתועד";
/** A customer without an account manager: the one wording wherever an owner would show. */
export const NO_OWNER_LABEL = "ללא מנהל לקוח";

export type DormancyBucket = "attention" | "dormant" | "unknown" | "active";
export const DORMANCY: Record<DormancyBucket, { label: string; tone: Tone }> = {
  attention: { label: "3–6 חודשים", tone: "warning" },
  dormant: { label: "מעל 6 חודשים", tone: "warning" },
  unknown: { label: NEVER_CONTACTED_LABEL, tone: "neutral" },
  active: { label: "בקשר", tone: "success" },
};

export type ClientView = "mine" | "dormant" | "all";
export const CLIENT_VIEWS: Record<ClientView, string> = {
  mine: "הלקוחות שלי",
  dormant: "לחידוש קשר",
  all: "כל הלקוחות",
};

/* ---------- Due ---------- */

export type Due = "late" | "today" | "upcoming";
export const DUE: Record<Due, { label: string; tone: Tone }> = {
  late: { label: "באיחור", tone: "danger" },
  today: { label: "היום", tone: "warning" },
  upcoming: { label: "בהמשך", tone: "neutral" },
};

/* ---------- People ---------- */

export const ROLE_LINES = {
  sales_rep: "נציג/ת מכירות",
  sales_manager: "מנהל/ת מכירות",
  sales_admin: "מנהל/ת מערכת",
} as const;

export const MONEY_LOCKED_TOOLTIP = "זמין למנהל/ת הלקוח";
export const UNAVAILABLE_TOOLTIP = "לא זמין עדיין";
export const MINE_LABEL = "שלי";
export const ownerOf = (name: string) => `של ${name}`;
export const ownerLine = (name: string) => `מנהל/ת: ${name}`;

/** Collections (גבייה) stay hidden until Hashavshevet is connected (C3/C4). */
export const HAS_COLLECTIONS = false;
