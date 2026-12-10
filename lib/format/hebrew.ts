const months = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];

/** Business dates must not change with the viewer's time zone. */
export function hebrewDate(value: string, includeYear = true): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.slice(0, 10));
  if (!match) return value;
  const [, y, m, d] = match;
  const parsed = new Date(`${y}-${m}-${d}T12:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== `${y}-${m}-${d}`) return value;
  return `${Number(d)} ב${months[Number(m) - 1]}${includeYear ? ` ${y}` : ""}`;
}

export function hebrewDateRange(from: string, to: string): string {
  return `${hebrewDate(from)} עד ${hebrewDate(to)}`;
}

export function hebrewTimestamp(value?: string | null): string | null {
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  const d = new Date(value);
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const time = new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
  return `${hebrewDate(date)} בשעה ${time}`;
}

/** Display-only normalization; never modifies stored answers or business values. */
export function readableHebrewDates(text: string): string {
  return text
    .replace(new RegExp(`\\b(\\d{1,2})[–—-](\\d{1,2})(?=\\s+ב(?:${months.join("|")}))`, "g"), (original, from, to) => Number(from) <= Number(to) ? `${Number(from)} עד ${Number(to)}` : original)
    .replace(/\b(\d{1,2})[–—-](\d{1,2})\.(\d{1,2})\.(\d{4})\b/g, (original, from, to, month, year) => {
      const a = `${year}-${month.padStart(2, "0")}-${from.padStart(2, "0")}`;
      const b = `${year}-${month.padStart(2, "0")}-${to.padStart(2, "0")}`;
      if (hebrewDate(a) === a || hebrewDate(b) === b || Number(from) > Number(to)) return original;
      return `${Number(from)} עד ${hebrewDate(b)}`;
    })
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, (value) => hebrewDate(value))
    .replace(/\b(\d{1,2})([./])(\d{1,2})\2(\d{4})\b/g, (original, day, _separator, month, year) => {
      const iso = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
      const formatted = hebrewDate(iso);
      return formatted === iso ? original : formatted;
    });
}

/**
 * The reverse, for one-line headers (the ✦ dock scope): "4 בדצמבר עד 10 בדצמבר 2026" → "4.12–10.12.2026",
 * "1 בינואר 2022 עד 10 בדצמבר 2026" → "1.1.2022–10.12.2026", "10 בדצמבר 2026" → "10.12.2026". Render the result
 * through an LTR-isolating text component (BidiText) so the range never reads backwards.
 */
export function compactHebrewDates(text: string): string {
  const month = `ב(${months.join("|")})`;
  const monthNo = (name: string) => months.indexOf(name) + 1;
  return text
    .replace(new RegExp(`(\\d{1,2}) ${month}(?: (\\d{4}))? עד (\\d{1,2}) ${month} (\\d{4})`, "g"), (_m, d1, m1, y1, d2, m2, y2) => {
      const from = `${Number(d1)}.${monthNo(m1)}${y1 && y1 !== y2 ? `.${y1}` : ""}`;
      // U+2060 (word joiner) after the dash: the range wraps as one piece, never "1.1–" / "10.12.2026".
      return `${from}–\u2060${Number(d2)}.${monthNo(m2)}.${y2}`;
    })
    .replace(new RegExp(`(\\d{1,2}) ${month} (\\d{4})`, "g"), (_m, d, m, y) => `${Number(d)}.${monthNo(m)}.${y}`);
}
