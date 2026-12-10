/**
 * Fixed replies. These are the ONLY texts that may ever go to a number that is not a
 * verified staff link, and they carry no business data.
 */
export const WHATSAPP_REFUSAL_TEXT =
  "המספר הזה אינו מחובר למערכת גסטליט, ולכן אין באפשרותי לענות. עובדי החברה יכולים לחבר מספר במסך 'החשבון שלי'.";

export const WHATSAPP_RATE_LIMIT_TEXT =
  "הגעת למגבלת ההודעות בוואטסאפ לפרק הזמן הזה. אפשר להמשיך בצ'אט שבמערכת, או לנסות שוב מאוחר יותר.";

export const FIXED_UNVERIFIED_TEXTS = new Set([
  WHATSAPP_REFUSAL_TEXT,
  WHATSAPP_RATE_LIMIT_TEXT,
]);

export const WHATSAPP_UNSUPPORTED_TEXT =
  "כרגע אפשר לשלוח לי הודעות טקסט בלבד.";

export const WHATSAPP_NO_AI_ACCESS_TEXT =
  "לחשבון שלך אין הרשאה לעוזר הנתונים. אפשר לפנות למנהל המערכת.";

export const WHATSAPP_ERROR_TEXT =
  "לא הצלחתי לענות כרגע. נסו שוב בעוד כמה דקות, או בצ'אט שבמערכת.";

export const WHATSAPP_BLOCKED_TEXT =
  "את הבקשה הזו אי אפשר לבצע בוואטסאפ. אפשר לשאול שאלה על הנתונים שלך.";

export const whatsAppOtpText = (code: string) =>
  `קוד האימות שלך לחיבור הוואטסאפ לגסטליט: ${code}\nהקוד בתוקף ל-10 דקות. אם לא ביקשת אותו, אפשר להתעלם מההודעה.`;
