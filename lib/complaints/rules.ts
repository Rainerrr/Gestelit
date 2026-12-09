// Pure rules for employee complaints: shared by the public form, the API and
// the HR screens. No server-only imports here.

export const COMPLAINT_CATEGORIES = [
  "safety",
  "conduct",
  "pay",
  "shifts",
  "equipment",
  "other",
] as const;
export type ComplaintCategory = (typeof COMPLAINT_CATEGORIES)[number];

export const complaintCategoryLabels: Record<ComplaintCategory, string> = {
  safety: "בטיחות",
  conduct: "יחס פוגעני או הטרדה",
  pay: "שכר ותנאים",
  shifts: "שעות ומשמרות",
  equipment: "ציוד וסביבת עבודה",
  other: "אחר",
};

export const COMPLAINT_STATUSES = [
  "new",
  "received",
  "in_progress",
  "resolved",
  "closed",
] as const;
export type ComplaintStatus = (typeof COMPLAINT_STATUSES)[number];

export const complaintStatusLabels: Record<ComplaintStatus, string> = {
  new: "חדשה",
  received: "התקבלה",
  in_progress: "בטיפול",
  resolved: "טופלה",
  closed: "נסגרה",
};

/** Small status dot colours (neutral palette, never the brand purple). */
export const complaintStatusDot: Record<ComplaintStatus, string> = {
  new: "bg-blue-500",
  received: "bg-amber-500",
  in_progress: "bg-orange-500",
  resolved: "bg-emerald-500",
  closed: "bg-zinc-400",
};

/** Plain-language status for the public status page (no case content). */
export const complaintPublicStatusText: Record<ComplaintStatus, string> = {
  new: "הפנייה התקבלה במערכת וממתינה לטיפול.",
  received: "הפנייה התקבלה אצל הגורם המטפל.",
  in_progress: "הפנייה בטיפול.",
  resolved: "הטיפול בפנייה הסתיים.",
  closed: "הפנייה נסגרה.",
};

// Mirrors public.employee_complaint_transition_allowed in the migration.
export const COMPLAINT_TRANSITIONS: Record<ComplaintStatus, ComplaintStatus[]> =
  {
    new: ["received", "closed"],
    received: ["in_progress", "resolved", "closed"],
    in_progress: ["resolved", "closed"],
    resolved: ["in_progress", "closed"],
    closed: [],
  };

export const isComplaintStatus = (value: unknown): value is ComplaintStatus =>
  typeof value === "string" &&
  (COMPLAINT_STATUSES as readonly string[]).includes(value);

export const isComplaintCategory = (
  value: unknown,
): value is ComplaintCategory =>
  typeof value === "string" &&
  (COMPLAINT_CATEGORIES as readonly string[]).includes(value);

export const canTransitionComplaint = (
  from: ComplaintStatus,
  to: ComplaintStatus,
) => COMPLAINT_TRANSITIONS[from].includes(to);

/** A move to "resolved" needs a resolution note; "closed" needs a reason. */
export const complaintTransitionNeedsNote = (
  to: ComplaintStatus,
  existingResolutionNote: string | null,
) =>
  to === "closed" ||
  (to === "resolved" && !existingResolutionNote?.trim());

// ---------------------------------------------------------------- public ref

/** 32 unambiguous characters (no I, O, 0, 1). */
export const PUBLIC_REF_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const PUBLIC_REF_PATTERN = /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;

export const generatePublicRef = (randomIndex: (max: number) => number) => {
  let ref = "";
  for (let i = 0; i < 8; i++) {
    if (i === 4) ref += "-";
    ref += PUBLIC_REF_ALPHABET[randomIndex(PUBLIC_REF_ALPHABET.length)];
  }
  return ref;
};

/** Accepts "abcd2345", "ABCD 2345" or "ABCD-2345"; returns null if invalid. */
export const normalizePublicRef = (value: unknown) => {
  if (typeof value !== "string") return null;
  const compact = value.toUpperCase().replace(/[\s-]/g, "");
  if (compact.length !== 8) return null;
  const ref = `${compact.slice(0, 4)}-${compact.slice(4)}`;
  return PUBLIC_REF_PATTERN.test(ref) ? ref : null;
};

// ---------------------------------------------------------------- submission

export const COMPLAINT_DESCRIPTION_MIN = 5;
export const COMPLAINT_DESCRIPTION_MAX = 4000;
export const COMPLAINT_NOTE_MAX = 4000;

export type ComplaintSubmissionInput = {
  category?: unknown;
  description?: unknown;
  mode?: unknown;
  name?: unknown;
  phone?: unknown;
  workerCode?: unknown;
};

export type ComplaintSubmission =
  | {
      isAnonymous: true;
      category: ComplaintCategory;
      description: string;
    }
  | {
      isAnonymous: false;
      category: ComplaintCategory;
      description: string;
      contactName: string;
      contactPhone: string;
      workerCode: string | null;
    };

export type ComplaintFieldErrors = Partial<
  Record<"category" | "description" | "mode" | "name" | "phone" | "workerCode", string>
>;

const text = (value: unknown) => (typeof value === "string" ? value : "");

/** Strips separators; keeps a leading "+". Returns null if not 7-15 digits. */
export const normalizePhone = (value: unknown) => {
  const raw = text(value).trim();
  if (!raw) return null;
  const plus = raw.startsWith("+") ? "+" : "";
  const digits = raw.replace(/[\s\-().]/g, "").replace(/^\+/, "");
  if (!/^[0-9]{7,15}$/.test(digits)) return null;
  return plus + digits;
};

/**
 * Validates the public form. For an anonymous submission the identity fields
 * are ignored entirely: they are neither validated nor returned, so they can
 * never reach the database.
 */
export const validateComplaintSubmission = (
  input: ComplaintSubmissionInput,
):
  | { ok: true; value: ComplaintSubmission }
  | { ok: false; errors: ComplaintFieldErrors } => {
  const errors: ComplaintFieldErrors = {};
  const category = text(input.category);
  if (!isComplaintCategory(category)) errors.category = "יש לבחור נושא";

  const description = text(input.description).trim();
  if (description.length < COMPLAINT_DESCRIPTION_MIN)
    errors.description = "יש לכתוב לפחות כמה מילים";
  else if (description.length > COMPLAINT_DESCRIPTION_MAX)
    errors.description = `עד ${COMPLAINT_DESCRIPTION_MAX} תווים`;

  const mode = text(input.mode);
  if (mode !== "anonymous" && mode !== "named")
    errors.mode = "יש לבחור אנונימי או בשם";

  if (mode === "named") {
    const name = text(input.name).trim().replace(/\s+/g, " ");
    if (name.length < 2 || name.length > 120) errors.name = "יש לכתוב שם";
    const phone = normalizePhone(input.phone);
    if (!phone) errors.phone = "יש לכתוב מספר טלפון תקין";
    const workerCode = text(input.workerCode).trim();
    if (workerCode && !/^[0-9A-Za-z-]{1,40}$/.test(workerCode))
      errors.workerCode = "מספר עובד יכול להכיל ספרות ואותיות באנגלית בלבד";
    if (Object.keys(errors).length > 0) return { ok: false, errors };
    return {
      ok: true,
      value: {
        isAnonymous: false,
        category: category as ComplaintCategory,
        description,
        contactName: name,
        contactPhone: phone as string,
        workerCode: workerCode || null,
      },
    };
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      isAnonymous: true,
      category: category as ComplaintCategory,
      description,
    },
  };
};

export type ComplaintInsertRow = {
  public_ref: string;
  category: ComplaintCategory;
  description: string;
  is_anonymous: boolean;
  worker_id: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  worker_code_entered: string | null;
  attachment_path: string | null;
};

/**
 * The only way a database row is built from a submission. Anonymous rows get
 * NULL for every identity column even if a worker match was passed in.
 */
export const buildComplaintInsertRow = (
  value: ComplaintSubmission,
  extra: {
    publicRef: string;
    matchedWorkerId: string | null;
    attachmentPath: string | null;
  },
): ComplaintInsertRow => ({
  public_ref: extra.publicRef,
  category: value.category,
  description: value.description,
  is_anonymous: value.isAnonymous,
  worker_id: value.isAnonymous ? null : extra.matchedWorkerId,
  contact_name: value.isAnonymous ? null : value.contactName,
  contact_phone: value.isAnonymous ? null : value.contactPhone,
  worker_code_entered: value.isAnonymous ? null : value.workerCode,
  attachment_path: extra.attachmentPath,
});

// ---------------------------------------------------------------- HR actions

export type ComplaintAction =
  | { action: "receive" }
  | { action: "assign"; assignedTo: string | null }
  | { action: "status"; toStatus: ComplaintStatus; note: string | null }
  | { action: "resolution"; note: string | null }
  | { action: "note"; note: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const parseComplaintAction = (
  body: unknown,
): { ok: true; value: ComplaintAction } | { ok: false; error: string } => {
  const b = (body ?? {}) as Record<string, unknown>;
  const note = text(b.note).trim();
  if (note.length > COMPLAINT_NOTE_MAX) return { ok: false, error: "NOTE_TOO_LONG" };
  switch (b.action) {
    case "receive":
      return { ok: true, value: { action: "receive" } };
    case "assign": {
      const assignedTo = b.assignedTo == null || b.assignedTo === "" ? null : text(b.assignedTo);
      if (assignedTo !== null && !UUID.test(assignedTo))
        return { ok: false, error: "ASSIGNEE_INVALID" };
      return { ok: true, value: { action: "assign", assignedTo } };
    }
    case "status":
      if (!isComplaintStatus(b.toStatus))
        return { ok: false, error: "INVALID_STATUS_TRANSITION" };
      return {
        ok: true,
        value: { action: "status", toStatus: b.toStatus, note: note || null },
      };
    case "resolution":
      return { ok: true, value: { action: "resolution", note: note || null } };
    case "note":
      if (!note) return { ok: false, error: "NOTE_REQUIRED" };
      return { ok: true, value: { action: "note", note } };
    default:
      return { ok: false, error: "INVALID_ACTION" };
  }
};

export const complaintActionErrorMessages: Record<string, string> = {
  INVALID_STATUS_TRANSITION: "לא ניתן להעביר את הפנייה לסטטוס הזה מהסטטוס הנוכחי.",
  RESOLUTION_NOTE_REQUIRED: "כדי לסמן כטופלה יש לכתוב סיכום טיפול.",
  NOTE_REQUIRED: "יש לכתוב הערה.",
  NOTE_TOO_LONG: `ההערה ארוכה מדי (עד ${COMPLAINT_NOTE_MAX} תווים).`,
  ASSIGNEE_INVALID: "לא ניתן לשייך למשתמש הזה.",
  NOT_FOUND: "הפנייה לא נמצאה.",
  INVALID_ACTION: "הפעולה אינה מוכרת.",
};

// ---------------------------------------------------------------- timeline + CSV

export type ComplaintEventType =
  | "created"
  | "received"
  | "assigned"
  | "status_changed"
  | "resolution_updated"
  | "note";

export type ComplaintEventRecord = {
  event_type: ComplaintEventType;
  actor_id: string | null;
  from_status: string | null;
  to_status: string | null;
  note: string | null;
  details: Record<string, unknown> | null;
  at: string;
};

export type ComplaintRecord = {
  id: string;
  public_ref: string;
  category: string;
  description: string;
  is_anonymous: boolean;
  worker_id: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  worker_code_entered: string | null;
  attachment_path: string | null;
  status: string;
  received_by: string | null;
  assigned_to: string | null;
  received_at: string | null;
  resolved_at: string | null;
  resolution_note: string | null;
  created_at: string;
  updated_at: string;
};

const statusLabel = (value: string | null) =>
  value && isComplaintStatus(value) ? complaintStatusLabels[value] : (value ?? "");

/** Hebrew one-line description of a history event (actor shown separately). */
export const describeComplaintEvent = (
  event: ComplaintEventRecord,
  userName: (id: string | null | undefined) => string,
) => {
  switch (event.event_type) {
    case "created":
      return "הפנייה נפתחה";
    case "received":
      return event.from_status !== event.to_status
        ? `קיבל/ה את הפנייה (${statusLabel(event.from_status)} ← ${statusLabel(event.to_status)})`
        : "קיבל/ה את הפנייה";
    case "assigned": {
      const to = event.details?.assigned_to as string | null | undefined;
      return to ? `שויך/ה לטיפול: ${userName(to)}` : "השיוך לטיפול הוסר";
    }
    case "status_changed":
      return `סטטוס: ${statusLabel(event.from_status)} ← ${statusLabel(event.to_status)}`;
    case "resolution_updated":
      return "סיכום הטיפול עודכן";
    case "note":
      return "הערה";
    default:
      return event.event_type;
  }
};

const formatDateTime = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("he-IL", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
};

/** Quotes a CSV cell and neutralises spreadsheet formulas. */
export const csvCell = (value: unknown) => {
  let s = value == null ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};

export const COMPLAINTS_CSV_HEADERS = [
  "מספר פנייה",
  "נפתחה",
  "נושא",
  "סוג פנייה",
  "שם",
  "טלפון",
  "מספר עובד שהוזן",
  "עובד מזוהה",
  "סטטוס",
  "התקבלה על ידי",
  "התקבלה בתאריך",
  "אחראי טיפול",
  "טופלה בתאריך",
  "סיכום טיפול",
  "תיאור",
  "היסטוריה",
];

/** CSV (UTF-8 with BOM for Excel) — one row per case, timeline in the last column. */
export const buildComplaintsCsv = (
  complaints: ComplaintRecord[],
  eventsByComplaint: Map<string, ComplaintEventRecord[]>,
  names: { user: (id: string | null | undefined) => string; worker: (id: string | null | undefined) => string },
) => {
  const lines = [COMPLAINTS_CSV_HEADERS.map(csvCell).join(",")];
  for (const c of complaints) {
    const anonymous = c.is_anonymous;
    const timeline = (eventsByComplaint.get(c.id) ?? [])
      .map((e) => {
        const actor = e.actor_id ? ` · ${names.user(e.actor_id)}` : "";
        const note = e.note ? ` · ${e.note}` : "";
        return `${formatDateTime(e.at)}${actor} · ${describeComplaintEvent(e, names.user)}${note}`;
      })
      .join("\n");
    lines.push(
      [
        c.public_ref,
        formatDateTime(c.created_at),
        isComplaintCategory(c.category) ? complaintCategoryLabels[c.category] : c.category,
        anonymous ? "אנונימית" : "מזוהה",
        anonymous ? "" : c.contact_name,
        anonymous ? "" : c.contact_phone,
        anonymous ? "" : c.worker_code_entered,
        anonymous || !c.worker_id ? "" : names.worker(c.worker_id),
        statusLabel(c.status),
        c.received_by ? names.user(c.received_by) : "",
        formatDateTime(c.received_at),
        c.assigned_to ? names.user(c.assigned_to) : "",
        formatDateTime(c.resolved_at),
        c.resolution_note,
        c.description,
        timeline,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return `﻿${lines.join("\r\n")}\r\n`;
};
