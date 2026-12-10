/**
 * §3.7 file names, client-safe: "{area} {search?} {from}–{to}.xlsx" with Hebrew d.m.yyyy
 * ("רכש למינציה 1.1.2026–9.12.2026.xlsx"). Shared by the download route (the real Content-Disposition) and the
 * chat's export card (the name it shows before the download), so both always agree.
 */

const safeName = (value: string) => value.replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
const day = (date = new Date()) => new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", day: "numeric", month: "numeric", year: "numeric" }).format(date).replace(/\//g, ".");

const DATE_PART = /\d{1,2}\.\d{1,2}\.\d{4}|\d{4}-\d{2}-\d{2}/;

/**
 * The title's own " · range" part is dropped so the period is never written twice; with no range the file is
 * stamped with today.
 */
export function tableFilename(title: string, range: string | null, now?: Date) {
  const area = title.split(" · ").filter((part) => !DATE_PART.test(part)).join(" ");
  // ISO dates in the range ("2026-01-01–2026-12-10") read as the contract's d.m.yyyy ("1.1.2026–10.12.2026").
  const period = range?.replace(/(\d{4})-(\d{2})-(\d{2})/g, (_, year: string, month: string, date: string) => `${Number(date)}.${Number(month)}.${year}`);
  return `${safeName(`${area} ${period || day(now)}`)}.xlsx`;
}

const HE_MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
const HE_DAY = new RegExp(`(\\d{1,2})\\s+ב?(${HE_MONTHS.join("|")})\\s+(\\d{4})`, "g");

/** "10 בדצמבר 2025 עד 10 בדצמבר 2026" → "10.12.2025–10.12.2026" (the contract's file-name dates). */
export function numericDates(text: string) {
  const months = HE_MONTHS.join("|");
  return text
    // "1 בינואר עד 10 בדצמבר 2026": the first date borrows the year of the second.
    .replace(new RegExp(`(\\d{1,2})\\s+ב?(${months})\\s+עד\\s+(\\d{1,2})\\s+ב?(${months})\\s+(\\d{4})`, "g"), (_, d1: string, m1: string, d2: string, m2: string, year: string) => `${d1} ב${m1} ${year} עד ${d2} ב${m2} ${year}`)
    .replace(HE_DAY, (_, day: string, month: string, year: string) => `${Number(day)}.${HE_MONTHS.indexOf(month) + 1}.${year}`)
    .replace(/(\d{1,2}\.\d{1,2}\.\d{4})\s*(?:עד|-|–)\s*(\d{1,2}\.\d{1,2}\.\d{4})/g, "$1–$2");
}

/** A title that carries its own period ("… · 1.1.2026–10.12.2026") keeps it in the name; otherwise today. */
export function titleFilename(rawTitle: string, now?: Date) {
  const title = numericDates(rawTitle);
  const range = title.split(" · ").find((part) => DATE_PART.test(part)) ?? null;
  return tableFilename(title, range?.trim() ?? null, now);
}
