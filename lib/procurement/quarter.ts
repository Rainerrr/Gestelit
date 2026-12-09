const ORDINALS = ["ראשון", "שני", "שלישי", "רביעי"];

/**
 * "2026-10-01" (a quarter's first day, as get_procurement_analysis returns it) → "רבעון רביעי 2026".
 * Reads the calendar date from the string itself, so no time zone can shift the quarter.
 * Anything that is not a YYYY-MM date is returned unchanged.
 */
export function hebrewQuarterLabel(value: unknown): string {
  const text = String(value ?? "");
  const match = /^(\d{4})-(\d{2})/.exec(text);
  if (!match) return text;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return text;
  return `רבעון ${ORDINALS[Math.floor((month - 1) / 3)]} ${match[1]}`;
}

/** An invoice timestamp → its Israel calendar date "DD.MM.YYYY" ("" when missing or invalid). */
export function israelInvoiceDate(value: unknown): string {
  if (value == null || value === "") return "";
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", day: "2-digit", month: "2-digit", year: "numeric" }).format(date);
}
