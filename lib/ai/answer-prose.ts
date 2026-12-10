/**
 * Prose clean-up for ✦ answers (admin spec §4.5, A8), applied on the server after the model answers. The model is
 * told the same rules; these make them hold when it does not:
 *  - the dock header already carries the period (scope label), so a headline never OPENS by restating the range;
 *  - no system wording ("(ברירת מחדל)", "(חשבונית ספק)", "הטווח נבחר לפי השאלה", tools, queries, cache);
 *  - Hebrew number agreement ("שורה אחת", never "1 שורות" / "שורת אחת");
 *  - a note that repeats the table's own footer line is dropped;
 *  - with a table, typed rows in `body` are dropped (A3: the model never types rows), other prose becomes notes.
 * Pure and browser-safe.
 */

const MONTHS = "ינואר|פברואר|מרץ|מרס|אפריל|מאי|יוני|יולי|אוגוסט|ספטמבר|אוקטובר|נובמבר|דצמבר";
const DAY = `\\d{1,2}\\s+ב?(?:${MONTHS})(?:\\s+\\d{4})?`;
const NUMERIC_DAY = "\\d{1,2}\\.\\d{1,2}(?:\\.\\d{2,4})?";
const ANY_DAY = `(?:${DAY}|${NUMERIC_DAY})`;
/** "1 בינואר 2022 עד 10 בדצמבר 2026 (ברירת מחדל): " / "מ-1.1 עד 10.12.2026, " at the very start. */
const RANGE_PREFIX = new RegExp(`^\\s*(?:בטווח\\s+|בתקופה\\s+|טווח(?:\\s+הנתונים)?:?\\s+)?(?:מ-?|מה-?)?${ANY_DAY}\\s*(?:עד|–|-)\\s*${ANY_DAY}(?:\\s*\\((?:ברירת מחדל|ברירת המחדל)[^)]*\\))?\\s*[:,·–-]\\s*`);
/** "צריכת נייר 1 בינואר 2022 עד 10 בדצמבר 2026: …": the range between the subject and the colon. */
const RANGE_BEFORE_COLON = new RegExp(`\\s+(?:בטווח\\s+|בתקופה\\s+|בין\\s+)?(?:מ-?|מה-?)?${ANY_DAY}\\s*(?:עד|–|-|ל-?)\\s*${ANY_DAY}(?:\\s*\\((?:ברירת מחדל|ברירת המחדל)[^)]*\\))?\\s*(?=:)`);
/** "…, מהחדשה ביותר (6 בדצמבר 2026) ועד 11 בנובמבר 2026" at the end: a closing clause that only restates the span. */
const TRAILING_RANGE = new RegExp(`[,;]?\\s+(?:מה(?:חדשה|חדש|ישנה|ישן|אחרונה|אחרון|ראשונה|ראשון)(?:\\s+ביותר)?|בין|החל\\s+מ?-?)[^,.;:]*?${ANY_DAY}[^,.;:]*?(?:ועד|עד|ל-?)\\s*(?:ה-?)?${ANY_DAY}\\)?\\s*\\.?$`);
const SYSTEM_PARENS = /\s*\((?:ברירת מחדל|ברירת המחדל|חשבונית ספק|חשבוניות ספק|שורות חשבונית ספק|לפי חשבוניות ספק)\)/g;
/** Notes that only describe how the range or the data was chosen, or talk about the system. */
const SYSTEM_NOTE = /(?:לא|אינו|אינה|אינם|אינן)\s+(?:מופיע|מופיעה|מופיעים|מופיעות|נמצא|נמצאה|נמצאו|קיים|קיימת|זמין|זמינה)\s+(?:ב|מ)(?:נתונים|מידע|רשומות)|בנתונים שנשלפו|שנשלפו|אין (?:לי |בידי )?(?:מידע|נתונים) על (?:הסיבה|למה)|(?:אבל|אך) לא את (?:סיבת|הסיבה)|אינ[וה] מוכיח|הטווח (?:הוא )?(?:ברירת|בררת)|הטווח נבחר|טווח ברירת ה?מחדל|נבחר לפי השאלה|ברירת המחדל היא|שאילת|מטמון|הכלי |הכלים |\bsession\b|סשן|נבנתה טבלה|הטבלה (?:מוצגת|למעלה|מצורפת)|כפתור (?:ה)?אקסל/;

/** Hebrew agreement for a count of one. */
export function fixAgreement(text: string) {
  return text
    .replace(/שורת אחת/g, "שורה אחת")
    .replace(/(^|[^\d.,])1 שורות/g, "$1שורה אחת")
    .replace(/(^|[^\d.,])1 חשבוניות/g, "$1חשבונית אחת")
    .replace(/(^|[^\d.,])1 ספקים/g, "$1ספק אחד")
    .replace(/(^|[^\d.,])1 לקוחות/g, "$1לקוח אחד")
    .replace(/(^|[^\d.,])1 עבודות/g, "$1עבודה אחת")
    .replace(/(^|[^\d.,])1 פריטים/g, "$1פריט אחד");
}

export function tidyHeadline(headline: string) {
  let text = headline.replace(SYSTEM_PARENS, "");
  const stripped = text.replace(RANGE_PREFIX, "").replace(RANGE_BEFORE_COLON, "").replace(TRAILING_RANGE, "");
  // Only when something is left: a headline that IS the range stays.
  if (stripped.trim().length >= 8) text = stripped.charAt(0).toLocaleUpperCase("he") + stripped.slice(1);
  return fixAgreement(text.replace(/\s{2,}/g, " ").trim());
}

const norm = (text: string) => text.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const wordSet = (text: string) => new Set(norm(text).split(" ").filter((word) => word.length >= 3));

/** True when most of the note's words are in one sentence of the table notes (it repeats the footer). */
export function repeatsTableNote(note: string, tableNotes: string[]) {
  const own = wordSet(note);
  if (own.size < 2) return false;
  return tableNotes.some((tableNote) => tableNote.split(/(?<=[.!?])\s+/).some((sentence) => {
    const theirs = wordSet(sentence);
    if (theirs.size < 2) return false;
    const shared = [...own].filter((word) => theirs.has(word)).length;
    return shared / own.size >= 0.6 || shared / theirs.size >= 0.8;
  }));
}

/** Separate figures in a sentence ("8 תחנות: כריכה 3, הדפסה 2, …" = typed rows, not a note). */
const figureCount = (text: string) => (text.replace(/\d{1,2}\s+ב?(?:${MONTHS})(?:\s+\d{4})?/g, " ").match(/\d[\d,.]*/g) ?? []).length;

/**
 * A note that only repeats a table row: it names a row's label (its first text cell) and a figure of the same row,
 * or it types 5+ figures (a list of counts). With the table on screen both add nothing.
 */
export function repeatsTableRows(note: string, rows: Array<Record<string, unknown>>) {
  if (!rows.length) return false;
  if (figureCount(note) >= 5) return true;
  const plain = norm(note);
  return rows.some((row) => {
    const values = Object.values(row);
    const label = values.find((value) => typeof value === "string" && value.trim().length >= 3 && !/^\d/.test(value));
    if (typeof label !== "string" || !plain.includes(norm(label))) return false;
    return values.some((value) => typeof value === "number" && Number.isFinite(value) && value !== 0 && new RegExp(`(^|[^\\d])${String(Math.abs(value)).replace(".", "\\.")}([^\\d]|$)`).test(note.replace(/,/g, "")));
  });
}

export function tidyNotes(notes: string[], options: { tableNotes?: string[]; headline?: string; tableRows?: Array<Record<string, unknown>> } = {}) {
  const seen = new Set<string>();
  const headline = options.headline ? norm(options.headline) : "";
  return notes
    .map((note) => fixAgreement(note.replace(SYSTEM_PARENS, "").replace(RANGE_PREFIX, "").trim()))
    .filter((note) => {
      const key = norm(note);
      if (!key || seen.has(key) || SYSTEM_NOTE.test(note)) return false;
      if (headline && (headline === key || headline.includes(key))) return false;
      if (options.tableNotes?.length && repeatsTableNote(note, options.tableNotes)) return false;
      if (options.tableRows?.length && repeatsTableRows(note, options.tableRows)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 3);
}

/** A markdown line that is a typed row: a bullet, a numbered item, a pipe row or a heading over a list. */
const LIST_LINE = /^\s*(?:[-*•]|\d+[.)]|\|)/;

/**
 * With a table attached, `body` is never shown as a second answer. Typed rows go (the table has them); a short
 * prose line that is not a list item may stay as a note. Returns at most `room` notes.
 */
export function bodyNotesWithTable(body: string, room: number) {
  if (room <= 0 || !body.trim()) return [];
  const lines = body.split("\n").map((line) => line.trim()).filter(Boolean);
  const listy = lines.filter((line) => LIST_LINE.test(line)).length;
  return lines
    .filter((line) => !LIST_LINE.test(line) && !/:$/.test(line) && line.length <= 220)
    // A body that is mostly a list is typed rows; its lead-in line ("הלקוחות ללא פעילות:") is not a note either.
    .filter(() => listy < 2 || lines.length - listy >= 2)
    .map((line) => line.replace(/\*\*|__/g, ""))
    .slice(0, room);
}

/** §4.8 "No rows": what to tap next instead of templates for a table that has nothing in it. */
export function emptyResultFollowups(options: { procurementSearch: boolean }) {
  return ["הרחיבו לשנה", ...(options.procurementSearch ? ["חפשו בספק במקום בפריט"] : [])];
}

/* ---------- Brevity (owner feedback 10 Dec 2026: "too dense", keep answers short) ---------- */

/** Prose budget of headline + notes, in words, when the user did not ask for detail. */
export const PROSE_WORD_CAP = 60;
/** A note longer than this is cut, at a sentence end when there is one inside the limit. */
const NOTE_WORD_CAP = 28;
/** Notes kept at most (the artifact carries the figures; the word budget usually binds first). */
const NOTES_MAX = 3;
/** "פירוט", "הסבר", "בהרחבה", "מפורט", "explain": the user asked for more than the short answer. */
const DETAIL = /פירוט|פרט\s+לי|תפרט|הסבר|תסביר|בהרחבה|מפורט|לעומק|כל הפרטים|explain|in detail/i;
export const wantsDetail = (question: string) => DETAIL.test(question);

export const countWords = (text: string) => text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;

const cutWords = (text: string, max: number) => {
  const words = text.trim().split(/\s+/);
  if (countWords(text) <= max) return text.trim();
  // Prefer a whole sentence: "תאריך האספקה עבר. בגסטליט הושלמו…" keeps the first sentence, never a cut clause.
  const sentences = text.trim().split(/(?<=[.!?])\s+/);
  let kept = "";
  for (const sentence of sentences) {
    const next = kept ? `${kept} ${sentence}` : sentence;
    if (countWords(next) > max) break;
    kept = next;
  }
  if (kept) return kept;
  const head: string[] = [];
  let count = 0;
  for (const word of words) {
    if (/[\p{L}\p{N}]/u.test(word)) count += 1;
    if (count > max) break;
    head.push(word);
  }
  return `${head.join(" ").replace(/[,;:–-]+$/, "")}…`;
};

/**
 * Headline + notes within PROSE_WORD_CAP words (unless `detail`): at most 3 notes, each cut to ~28 words, and notes
 * are dropped from the end until the budget holds. The headline is kept (it is ≤140 characters already).
 * `visuals` (tables + charts on screen) is kept for callers; the cap is the same with or without them.
 */
export function capProse(parts: { headline: string; notes: string[] }, options: { detail?: boolean; visuals?: number } = {}) {
  if (options.detail) return parts;
  const headline = parts.headline.trim();
  let notes = parts.notes.map((note) => cutWords(note, NOTE_WORD_CAP)).slice(0, NOTES_MAX);
  const total = () => countWords(headline) + notes.reduce((sum, note) => sum + countWords(note), 0);
  while (notes.length && total() > PROSE_WORD_CAP) notes = notes.slice(0, -1);
  return { headline, notes };
}
