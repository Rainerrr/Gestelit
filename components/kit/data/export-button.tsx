"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { int } from "@/lib/format/display";
import type { XlsxCellValue, XlsxColumn, XlsxDetails, XlsxSheet } from "@/lib/export/xlsx";
import type { DataColumn } from "@/components/kit/data/data-table";

/**
 * ExportButton (admin spec §3.3, §3.7): ghost "⤓ ייצוא". Builds the workbook IN THE BROWSER from exactly the rows
 * the table shows (lazy import of lib/export/xlsx.ts → exceljs; no API is added). For paged sources pass
 * `fetchAll`: it fetches every page through the same adapter first, with "מכין 312 שורות…".
 * A page that already has a server export route passes `href` instead (it must follow the same contract).
 *
 * Two ways to describe the sheet:
 *  - `sheets`: ready XlsxSheet[] (full control: summary sheets, typed columns);
 *  - `columns` + `rows`: kit DataColumn[] (uses exportLabel / exportType / exportValue / value / sum).
 */

export type ExportButtonProps<R> = {
  /** File name without .xlsx; build it with xlsxFilename(area, {search, from, to}). */
  filename: string;
  /** The "פרטים" sheet (title, range, filters, source, freshness, caveats). */
  details?: Omit<XlsxDetails, "rowCount">;
  sheets?: XlsxSheet[];
  columns?: DataColumn<R>[];
  rows?: R[];
  /** Sheet name for columns+rows ("פירוט"). */
  sheetName?: string;
  /** Paged sources: returns every row (same filters). */
  fetchAll?: (onProgress: (loaded: number, total?: number) => void) => Promise<R[]>;
  /** Total row count for the progress line. */
  total?: number;
  /** Server export route (kept where a page already has one). */
  href?: string;
  /** Label: admin "ייצוא" (default) · sales "ייצוא ל-Excel". */
  label?: string;
  disabled?: boolean;
  /** Only the ⤓ glyph is visible; the label becomes the accessible name and the hover title (chart cards). */
  iconOnly?: boolean;
  className?: string;
};

const plain = (value: unknown): string => (typeof value === "string" || typeof value === "number" ? String(value) : "");

/** DataColumn[] → XlsxColumn[] + rows (exported for AI tables and custom sheets). */
export function sheetFromColumns<R>(name: string, columns: DataColumn<R>[], rows: R[]): XlsxSheet {
  const used = columns.filter((column) => !column.noExport);
  const xlsxColumns: XlsxColumn[] = used.map((column) => ({
    key: column.key,
    label: column.exportLabel ?? (plain(column.header) || column.key),
    type: column.exportType ?? (column.numeric ? "decimal" : "text"),
    sum: column.sum,
  }));
  const xlsxRows = rows.map((row) => {
    const out: Record<string, XlsxCellValue> = {};
    for (const column of used) {
      if (column.exportValue) out[column.key] = column.exportValue(row);
      else if (column.value) out[column.key] = column.value(row) ?? null;
      else out[column.key] = plain(column.cell(row)) || null;
    }
    return out;
  });
  return { name, columns: xlsxColumns, rows: xlsxRows };
}

export function ExportButton<R>({
  filename, details, sheets, columns, rows, sheetName = "פירוט", fetchAll, total, href, label = "ייצוא", disabled, iconOnly, className,
}: ExportButtonProps<R>) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState(false);

  if (href) {
    return (
      <Button asChild variant="ghost" size="sm" className={cn("gap-1.5", className)}>
        <a href={href} download>
          <span aria-hidden>⤓</span>
          {label}
        </a>
      </Button>
    );
  }

  const handleExport = async () => {
    setError(false);
    try {
      let sourceRows = rows ?? [];
      if (fetchAll) {
        setBusy(total ? `מכין ${int(total)} שורות…` : "מכין שורות…");
        sourceRows = await fetchAll((loaded, all) => setBusy(`מכין ${int(all ?? total ?? loaded)} שורות… ${int(loaded)}`));
      } else setBusy("מכין קובץ…");
      const builtSheets = sheets ?? (columns ? [sheetFromColumns(sheetName, columns, sourceRows)] : []);
      const rowCount = builtSheets[0]?.rows.length ?? 0;
      const { downloadWorkbook } = await import("@/lib/export/xlsx");
      await downloadWorkbook({ sheets: builtSheets, details: details ? { ...details, rowCount } : undefined }, filename);
    } catch {
      setError(true);
    } finally {
      setBusy(null);
    }
  };

  return (
    <span className="inline-flex items-center gap-2">
      <Button type="button" variant="ghost" size="sm" disabled={disabled || Boolean(busy)} onClick={() => void handleExport()} title={iconOnly ? label : undefined} className={cn("gap-1.5", className)}>
        <span aria-hidden>⤓</span>
        {iconOnly ? <span className="sr-only">{label}</span> : label}
      </Button>
      {busy ? <span role="status" className="num text-[12px] text-muted-foreground">{busy}</span> : null}
      {error ? <span role="alert" className="text-[12px] text-late">הייצוא נכשל. נסו שוב.</span> : null}
    </span>
  );
}
