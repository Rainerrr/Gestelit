/** Client-safe (no exceljs): import this from pages; lib/export/xlsx.ts re-exports it. */
/** The workbook file name (§3.7): "{area} {search?} {from}–{to}.xlsx", e.g. "רכש למינציה 1.1.2026–9.12.2026.xlsx". */
export function xlsxFilename(area: string, options: { search?: string | null; from?: string | Date | null; to?: string | Date | null } = {}) {
  // Business dates are Israel calendar days (Asia/Jerusalem), never UTC: an export at 00:45 on 10.12 says 10.12.
  const israelDay = (at: Date) => {
    if (Number.isNaN(at.getTime())) return null;
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(at);
    const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
    return `${get("year")}-${get("month")}-${get("day")}`;
  };
  const day = (value: string | Date | null | undefined) => {
    if (!value) return null;
    const iso = typeof value === "string"
      ? (/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : israelDay(new Date(value)) ?? value)
      : israelDay(value);
    if (!iso) return null;
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
    return match ? `${Number(match[3])}.${Number(match[2])}.${match[1]}` : null;
  };
  const from = day(options.from);
  const to = day(options.to);
  const range = from && to ? `${from}–${to}` : from ?? to ?? "";
  const name = [area, options.search?.trim(), range].filter(Boolean).join(" ").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim();
  return `${name || "Gestelit"}.xlsx`;
}
