export const WALL_TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

// Recognize only a daily briefing. This produces an editable draft, never a subscription.
export function briefingTime(text: string): string | null {
  const q = text
    .toLowerCase()
    .replace(/[־–—-]/g, " ")
    .trim();
  if (
    !/(?:כל (?:יום|בוקר|ערב)|יומי|\bevery (?:day|morning|evening)\b|\bdaily\b)/.test(
      q,
    ) ||
    !/(?:ד[ו]?["״]?ח|סיכום|מייל|אתמול|דחוף|תזכיר|לשלוח|תשלח|report|brief|digest|email|yesterday|send|remind)/.test(
      q,
    ) ||
    /@|שבוע|חודש|ימי|חוץ|למעט|ביטול|בטל|אל ת|לא רוצה|הפסק|week|except|month|stop|cancel|don't|do not/.test(
      q,
    )
  )
    return null;
  const times = [
    ...q.matchAll(
      /(?:^|[^\d:./])(\d{1,2})(?:\s*:\s*(\d{2}))?\s*(am|pm)?(?![\d:/]|\.\d)/g,
    ),
  ];
  if (times.length !== 1) return null;
  const [, h, m = "00", part] = times[0];
  let hour = Number(h);
  if (part || /ערב|אחרי הצהריים|evening/.test(q)) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (part === "am" ? 0 : 12);
  }
  const time = String(hour).padStart(2, "0") + ":" + m;
  return WALL_TIME.test(time) ? time : null;
}
