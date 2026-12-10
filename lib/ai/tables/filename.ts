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

/** A title that carries its own period ("… · 1.1.2026–10.12.2026") keeps it in the name; otherwise today. */
export function titleFilename(title: string, now?: Date) {
  const range = title.split(" · ").find((part) => DATE_PART.test(part)) ?? null;
  return tableFilename(title, range?.trim() ?? null, now);
}
