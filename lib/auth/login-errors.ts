import type { SafeJsonResponse } from "@/lib/utils/safe-json";

const CODE_LABELS: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: "האימייל או הסיסמה לא נכונים",
  SALES_LOGIN_FAILED: "לא הצלחנו להתחבר. נסו שוב.",
  AUTHORIZATION_UNAVAILABLE:
    "לא הצלחנו לבדוק את ההרשאות כרגע. נסו שוב בעוד רגע.",
  SALES_AUTHORIZATION_UNAVAILABLE:
    "מערכת ההרשאות לא זמינה כרגע. נסו שוב בעוד כמה דקות.",
};

export const LOGIN_NETWORK_ERROR =
  "אין חיבור לשרת. בדקו את החיבור לאינטרנט. אם האינטרנט עובד, ייתכן שרשת המשרד חוסמת את האתר.";

export function retryMinutesLabel(seconds: number | null) {
  const minutes = Math.max(1, Math.ceil((seconds ?? 900) / 60));
  return minutes === 1 ? "בעוד דקה" : `בעוד ${minutes} דקות`;
}

/** A specific Hebrew reason for a failed login response. */
export function describeLoginFailure(result: SafeJsonResponse) {
  const code = typeof result.data?.error === "string" ? result.data.error : "";
  if (result.nonJson)
    return `התקבלה תשובה לא צפויה מהשרת (קוד ${result.status}). ייתכן שרשת המשרד או חומת האש חוסמות את הכניסה. נסו מרשת אחרת, או פנו למנהל הרשת ובדקו את דף מצב החיבור.`;
  if (result.status === 403)
    return "הכניסה נחסמה כי הדף נפתח מכתובת אחרת מזו של המערכת. פתחו את המערכת מהקישור הרשמי ונסו שוב.";
  if (result.status === 429)
    return `היו יותר מדי ניסיונות כניסה. נסו שוב ${retryMinutesLabel(result.retryAfterSeconds)}.`;
  if (result.status === 503)
    return "מערכת ההרשאות לא זמינה כרגע. נסו שוב בעוד כמה דקות.";
  if (result.status === 400)
    return "צריך למלא אימייל וסיסמה. אם מילאתם את שניהם, רעננו את הדף: ייתכן שנפתחה גרסה ישנה שלו.";
  return CODE_LABELS[code] ?? `לא הצלחנו להתחבר כרגע (קוד ${result.status}). נסו שוב.`;
}
