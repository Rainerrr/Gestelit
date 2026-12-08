/**
 * Validation for an HR correction of an in-app clock-in (decision Q11).
 * Pure: shared by the API route and its unit test.
 */
export type ClockInCorrection = { workerId: string; workDate: string; time: string; note: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export const CLOCK_IN_ERROR_LABELS: Record<string, string> = {
  INVALID_WORKER: "העובד לא זוהה.",
  INVALID_DATE: "התאריך אינו תקין.",
  INVALID_TIME: "יש להזין שעה בפורמט 07:30.",
  CLOCK_IN_NOTE_REQUIRED: "יש לכתוב סיבה לתיקון.",
  CLOCK_IN_IN_FUTURE: "שעת הכניסה לא יכולה להיות בעתיד.",
  CLOCK_IN_AFTER_CLOCK_OUT: "שעת הכניסה מאוחרת משעת היציאה.",
  WORKER_NOT_FOUND: "העובד לא נמצא.",
};

export const parseClockInCorrection = (
  body: unknown,
): { ok: true; value: ClockInCorrection } | { ok: false; error: string } => {
  const input = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const workerId = typeof input.workerId === "string" ? input.workerId : "";
  const workDate = typeof input.workDate === "string" ? input.workDate : "";
  const time = typeof input.time === "string" ? input.time.trim() : "";
  const note = typeof input.note === "string" ? input.note.trim() : "";
  if (!UUID.test(workerId)) return { ok: false, error: "INVALID_WORKER" };
  if (!DATE.test(workDate) || Number.isNaN(Date.parse(`${workDate}T00:00:00Z`))) return { ok: false, error: "INVALID_DATE" };
  if (!TIME.test(time)) return { ok: false, error: "INVALID_TIME" };
  if (note.length < 2 || note.length > 300) return { ok: false, error: "CLOCK_IN_NOTE_REQUIRED" };
  return { ok: true, value: { workerId, workDate, time, note } };
};
