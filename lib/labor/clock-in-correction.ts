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

/* ---------- Clock-out (admin spec §5.18: clock-in and clock-out editable both ways) ---------- */

/**
 * HR correction of the in-app clock-out. Without one, the app day ends at the worker's last action, so a worker
 * who walked away without logging out keeps a short (or long) gross day. Same rules as the clock-in: a reason is
 * required, and who, when and why are kept on the row.
 */
export type ClockOutCorrection = ClockInCorrection;

export const CLOCK_OUT_ERROR_LABELS: Record<string, string> = {
  ...CLOCK_IN_ERROR_LABELS,
  CLOCK_OUT_NO_CLOCK_IN: "אין שעת כניסה ביום הזה. יש להזין קודם שעת כניסה.",
  CLOCK_OUT_BEFORE_CLOCK_IN: "שעת היציאה מוקדמת משעת הכניסה.",
  CLOCK_OUT_IN_FUTURE: "שעת היציאה לא יכולה להיות בעתיד.",
};

export const parseClockOutCorrection = parseClockInCorrection;

/** Minutes Asia/Jerusalem is ahead of UTC at an instant (120 or 180). */
const jerusalemOffset = (at: Date) => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Jerusalem", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const local = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
  return Math.round((local - Math.floor(at.getTime() / 60_000) * 60_000) / 60_000);
};

/** "2026-12-08" + "16:30" (Israel wall clock) → ISO instant. */
export const jerusalemLocalIso = (workDate: string, time: string) => {
  const naive = Date.parse(`${workDate}T${time}:00Z`);
  const offset = jerusalemOffset(new Date(naive - jerusalemOffset(new Date(naive)) * 60_000));
  return new Date(naive - offset * 60_000).toISOString();
};

/**
 * Validates a clock-out against the day's clock-in and now. Pure; the data layer calls it with the stored row.
 * Returns an error code or null.
 */
export const clockOutError = (clockOutIso: string, clockInIso: string | null, now: Date = new Date()) => {
  if (!clockInIso) return "CLOCK_OUT_NO_CLOCK_IN";
  if (Date.parse(clockOutIso) > now.getTime()) return "CLOCK_OUT_IN_FUTURE";
  if (Date.parse(clockOutIso) < Date.parse(clockInIso)) return "CLOCK_OUT_BEFORE_CLOCK_IN";
  return null;
};
