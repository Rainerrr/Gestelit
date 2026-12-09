/** Client-safe (no exceljs): import this from pages; lib/export/xlsx.ts re-exports it. */
/** The workbook file name (§3.7): "{area} {search?} {from}–{to}.xlsx", e.g. "רכש למינציה 1.1.2026–9.12.2026.xlsx". */
export function xlsxFilename(area: string, options: { search?: string | null; from?: string | Date | null; to?: string | Date | null } = {}) {
  const day = (value: string | Date | null | undefined) => {
    if (!value) return null;
    const iso = typeof value === "string" ? value : value.toISOString();
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
    return match ? `${Number(match[3])}.${Number(match[2])}.${match[1]}` : null;
  };
  const from = day(options.from);
  const to = day(options.to);
  const range = from && to ? `${from}–${to}` : from ?? to ?? "";
  const name = [area, options.search?.trim(), range].filter(Boolean).join(" ").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim();
  return `${name || "Gestelit"}.xlsx`;
}
