/** Hebrew copy for the admin-management API error codes (moved from the old ניהול screen). */
const ERROR_COPY: Record<string, string> = {
  WORKER_CODE_EXISTS: "קוד העובד כבר קיים.",
  WORKER_HAS_ACTIVE_SESSIONS: "לעובד יש משמרת פתוחה. אפשר למחוק אחרי שהיא נסגרת.",
  WORKER_HAS_HR_RECORDS: "לעובד יש רישומי נוכחות או שכר, ולכן אי אפשר למחוק אותו. אפשר להשבית אותו במקום.",
  STATION_CODE_EXISTS: "קוד התחנה כבר קיים.",
  STATION_HAS_ACTIVE_SESSIONS: "בתחנה יש משמרת פתוחה. אפשר למחוק אחרי שהיא נסגרת.",
  STATION_DELETE_FAILED: "אי אפשר למחוק את התחנה כרגע.",
  ASSIGNMENT_EXISTS: "לעובד כבר יש הרשאה לתחנה.",
  ASSIGNMENT_NOT_FOUND: "ההרשאה לא נמצאה.",
  ASSIGNMENT_DELETE_FAILED: "הסרת ההרשאה נכשלה.",
  PRESET_IN_USE: "המסלול משמש עבודות פעילות, ולכן אי אפשר למחוק אותו.",
  PRESET_NOT_FOUND: "המסלול לא נמצא.",
  DUPLICATE_STATION: "אי אפשר להוסיף את אותה תחנה פעמיים.",
};

export function adminErrorText(error: unknown, fallback = "הפעולה נכשלה. נסו שוב.") {
  const code = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return ERROR_COPY[code] ?? fallback;
}
