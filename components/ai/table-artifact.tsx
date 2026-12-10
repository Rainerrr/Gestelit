"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import * as display from "@/lib/format/display";
import { copyTextToClipboard } from "@/lib/utils/copy-to-clipboard";
import { BidiText } from "@/components/ai/answer-text";
import type { AiTableArtifact, AiTableCell, AiTableColumn } from "@/lib/ai/tables/types";

/**
 * A table attached to an AI answer (admin spec §4.5–4.6): the kit's compact ledger look (36px rows, sunken
 * header, sticky first column, server totals on a double rule), at most 10 rows then "עוד n ›", and a ghost
 * "⤓ ייצוא" (R2: Excel is never a filled button). Job numbers link to the job drawer; a currency column formats
 * that row's money in its own currency and reads in Hebrew (ש״ח / דולר). "⤢ פתיחה כטבלה" opens /admin/ask/table/[id] (P7). Copy pastes TSV.
 * Rows come from the server's query, never from the model's text. Self-contained, so the admin dock, the sales
 * chat and any page can embed it with just `table`.
 */

type ColumnType = AiTableColumn["type"] | "id" | "integer" | "decimal" | "money" | "unit_price" | "percent" | "hours" | "datetime";
type TableWithExtras = AiTableArtifact & {
  /** Server-computed totals per column key (P7). */
  totals?: Record<string, AiTableCell> | null;
  currency?: string;
};

const PREVIEW = 10;
const NUMERIC = new Set<ColumnType>(["number", "integer", "decimal", "money", "unit_price", "percent", "hours"]);

const isNumeric = (column: AiTableColumn) => NUMERIC.has(column.type as ColumnType);

/** A column that holds ISO currency codes (open_debts.currency, purchase lines "מטבע"). */
const isCurrencyColumn = (column: Pick<AiTableColumn, "key" | "label">) =>
  column.key === "currency" || column.key.endsWith("_currency") || column.label === "מטבע";

/** Job-number columns open the job drawer on עבודות. */
const JOB_LINK_KEYS = new Set(["job_number", "gestelit_job_number"]);

/** The row's own currency when it has a currency column; otherwise the column's, then the table's. */
const rowCurrency = (columns: AiTableColumn[], row: Record<string, AiTableCell>, fallback: string) => {
  for (const column of columns) {
    if (!isCurrencyColumn(column)) continue;
    const value = row[column.key];
    if (display.isCurrencyCode(value)) return value.trim().toUpperCase();
  }
  return fallback;
};

/** One cell through lib/format/display.ts. Unknown is "—", never 0. */
export function formatAiCell(column: Pick<AiTableColumn, "type"> & Partial<Pick<AiTableColumn, "key" | "label" | "currency">>, value: AiTableCell, currency = "ILS"): string {
  if (value === null || value === undefined || value === "") return display.DASH;
  const type = column.type as ColumnType;
  if (column.key !== undefined && column.label !== undefined && isCurrencyColumn({ key: column.key, label: column.label })) {
    return display.currencyLabel(value);
  }
  if (typeof value === "number") {
    if (type === "money") return display.money2(value, currency);
    if (type === "unit_price") return display.unitPrice(value, currency);
    if (type === "percent") return display.pct(Math.abs(value) <= 1 ? value * 100 : value);
    if (type === "integer") return display.int(value);
    if (type === "id") return display.id(value);
    if (type === "hours") return value.toFixed(2);
    return display.qty(value);
  }
  if (type === "date" || type === "datetime") {
    if (/^\d{4}-\d{2}-\d{2}/.test(value)) return type === "datetime" ? display.dateTime(value) : display.date(value);
  }
  return String(value);
}

/* ---------- Narrow surfaces (the 400px dock, the phone sheet) ----------
 * When every column does not fit, the preview keeps the columns the question is about: the identity column first,
 * then the totalled figures (amount, quantity), money, days late and stations, dropping dates, IDs and the currency
 * code first. "כל העמודות" and "⤢ פתיחה כטבלה" show the rest; the file always has them all. */

const CHAR_PX = 7;
const CELL_PAD = 20;
const TEXT_CAP = 150;
const LATE_RE = /late|overdue|days|איחור|ימים|ימי/i;
const STATION_RE = /station|תחנה/i;

const isDateColumn = (column: AiTableColumn) => column.type === "date" || (column.type as ColumnType) === "datetime";

/** The column that names the row: the first that is not a date, a figure or a currency code (column 0 otherwise). */
export function identityColumnIndex(columns: AiTableColumn[]): number {
  const index = columns.findIndex((column) => !isDateColumn(column) && !isNumeric(column) && !isCurrencyColumn(column));
  return index >= 0 ? index : 0;
}

/** How much a column matters in a narrow preview (higher = kept first). */
export function columnPriority(column: AiTableColumn, hasTotal: boolean): number {
  if (isCurrencyColumn(column)) return 0;
  if (hasTotal || column.sum) return 6;
  const type = column.type as ColumnType;
  const text = `${column.key} ${column.label}`;
  if (LATE_RE.test(text) && !isDateColumn(column)) return 5;
  if (type === "money") return 5;
  if (type === "unit_price") return 4;
  if (STATION_RE.test(text)) return 4;
  if (isNumeric(column)) return 3;
  if (isDateColumn(column)) return 1;
  if (type === "id") return 1;
  return 2;
}

/**
 * The columns to show in `width` px, in display order (identity first, the rest in table order). null = all fit.
 * Widths are estimated from the header and the formatted preview values.
 */
export function fitColumns(table: AiTableArtifact, width: number, currency = "ILS"): AiTableColumn[] | null {
  const totals = (table as TableWithExtras).totals ?? null;
  const sample = table.previewRows.slice(0, PREVIEW);
  const estimate = (column: AiTableColumn, index: number) => {
    let longest = column.label.length;
    for (const row of sample) longest = Math.max(longest, formatAiCell(column, row[column.key], rowCurrency(table.columns, row, column.currency ?? currency)).length);
    if (totals && totals[column.key] !== null && totals[column.key] !== undefined) longest = Math.max(longest, formatAiCell(column, totals[column.key], column.currency ?? currency).length);
    // The identity column also carries the totals label "סה״כ (12 שורות)".
    if (index === identity && totals) longest = Math.max(longest, 15);
    const px = longest * CHAR_PX + CELL_PAD;
    return !isNumeric(column) ? Math.min(px, index === identity ? TEXT_CAP + 40 : TEXT_CAP) : px;
  };
  const identity = identityColumnIndex(table.columns);
  const widths = table.columns.map(estimate);
  if (widths.reduce((sum, px) => sum + px, 0) <= width) return null;
  const keep = new Set<number>([identity]);
  let used = widths[identity];
  const candidates = table.columns
    .map((column, index) => ({ index, priority: columnPriority(column, Boolean(totals && totals[column.key] !== null && totals[column.key] !== undefined)) }))
    .filter((candidate) => candidate.index !== identity && candidate.priority > 0)
    .sort((a, b) => b.priority - a.priority || a.index - b.index);
  for (const candidate of candidates) {
    // The most important figure always shows, even when it alone overflows.
    if (keep.size > 1 && used + widths[candidate.index] > width) continue;
    keep.add(candidate.index);
    used += widths[candidate.index];
  }
  const rest = table.columns.map((_, index) => index).filter((index) => index !== identity && keep.has(index));
  return [table.columns[identity], ...rest.map((index) => table.columns[index])];
}

const toTsv = (table: AiTableArtifact) =>
  [table.columns.map((column) => column.label).join("\t"), ...table.previewRows.map((row) => table.columns.map((column) => {
    const value = row[column.key];
    return value === null || value === undefined ? "" : String(value).replace(/[\t\n]/g, " ");
  }).join("\t"))].join("\n");

/**
 * Table links no longer expire (P7: the store keeps the owner and hash checks and ignores expires_at), so a table
 * from an older conversation still downloads; `expiresAt` on stored answers is ignored. `now` is kept for callers.
 */
export function AiTableArtifactView({ table, openHref, className }: { table: AiTableArtifact; now?: number; openHref?: string | null; className?: string }) {
  const [showAll, setShowAll] = useState(false);
  const [allColumns, setAllColumns] = useState(false);
  const [copied, setCopied] = useState(false);
  const [width, setWidth] = useState<number | null>(null);
  const surfaceRef = useRef<HTMLElement>(null);
  const extras = table as TableWithExtras;
  const currency = extras.currency ?? "ILS";

  useEffect(() => {
    const node = surfaceRef.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const fitted = !allColumns && width ? fitColumns(table, width, currency) : null;
  const columns = fitted ?? table.columns;
  const loaded = table.previewRows.length;
  const rows = showAll ? table.previewRows : table.previewRows.slice(0, PREVIEW);
  const hidden = loaded - rows.length;
  const hasDerived = table.columns.some((column) => column.derived);
  const totals = extras.totals ?? null;
  // Sales tables (/api/sales/…) have no admin table page (and no job drawer links).
  const adminTable = table.downloadUrl.startsWith("/api/admin/");
  const tableHref = openHref === undefined ? (table.downloadUrl.startsWith("/api/admin/") ? `/admin/ask/table/${encodeURIComponent(table.id)}` : null) : openHref;
  const rowsText = display.countNoun(table.totalRows, "שורה אחת", "שורות");
  const countLine = loaded < table.totalRows
    ? `מוצגות ${display.int(loaded)} מתוך ${display.int(table.totalRows)}${table.truncated ? "" : " · הקובץ כולל את כולן"}`
    : table.totalRows === 1 ? "שורה אחת · הקובץ כולל אותה" : `${rowsText}${table.totalRows ? " · הקובץ כולל את כולן" : ""}`;

  return (
    <section ref={surfaceRef} dir="rtl" aria-label={table.title} className={cn("overflow-hidden rounded-lg border bg-card", className)}>
      <header className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <h4 className="min-w-0 flex-1 truncate text-[13px] font-semibold" title={table.title}><BidiText text={table.title} /></h4>
        <span className="num text-[12px] text-muted-foreground">{rowsText}</span>
        {tableHref ? (
          <Button asChild variant="ghost" size="sm" className="h-8 px-2 text-[12px]">
            <Link href={tableHref}>⤢ פתיחה כטבלה</Link>
          </Button>
        ) : null}
        <Button asChild variant="ghost" size="sm" className="h-8 gap-1.5 px-2 text-[12px]">
          <a href={table.downloadUrl} download aria-label="הורדה ל-Excel">
            <span aria-hidden>⤓</span>
            ייצוא
          </a>
        </Button>
      </header>
      {loaded > 0 ? (
        <div className="overflow-x-auto overscroll-x-contain" tabIndex={0} role="region" aria-label={`תצוגה מקדימה: ${table.title}`}>
          <table className="w-full min-w-max border-collapse text-[13px]">
            <thead className="bg-sunken">
              <tr className="border-b border-rule-strong">
                {columns.map((column, index) => (
                  <th
                    key={column.key}
                    scope="col"
                    title={column.derived ? "נגזר מתיאור הפריט" : undefined}
                    className={cn("h-8 whitespace-nowrap px-2.5 text-[12px] font-semibold text-muted-foreground", isNumeric(column) ? "text-end" : "text-start", index === 0 && "sticky start-0 bg-sunken")}
                  >
                    {column.label}{column.derived ? " *" : ""}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((row, rowIndex) => (
                <tr key={rowIndex} className="h-9 hover:bg-sunken">
                  {columns.map((column, index) => {
                    const value = row[column.key];
                    const text = formatAiCell(column, value, rowCurrency(table.columns, row, column.currency ?? currency));
                    const jobHref = adminTable && JOB_LINK_KEYS.has(column.key) && text !== display.DASH
                      ? `/admin/jobs?job=${encodeURIComponent(String(value))}`
                      : null;
                    return (
                      <td
                        key={column.key}
                        title={typeof value === "string" ? value : undefined}
                        className={cn("px-2.5", isNumeric(column) ? "whitespace-nowrap text-end num" : cn(fitted ? "max-w-[10rem]" : "max-w-[16rem]", "truncate text-start"), index === 0 && "sticky start-0 bg-card", text === display.DASH && "text-ink-3")}
                      >
                        {jobHref ? (
                          <Link href={jobHref} className="text-primary hover:underline"><bdi dir="ltr">{text}</bdi></Link>
                        ) : isNumeric(column) || column.type === "id" ? <bdi dir="ltr">{text}</bdi> : <BidiText text={text} />}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
            {totals ? (
              <tfoot className="rule-double bg-sunken font-semibold">
                <tr className="h-9">
                  {columns.map((column, index) => (
                    <td key={column.key} className={cn("px-2.5", isNumeric(column) ? "whitespace-nowrap text-end num" : "text-start", index === 0 && "sticky start-0 bg-sunken")}>
                      {index === 0 && (totals[column.key] === undefined || totals[column.key] === null)
                        ? `סה״כ (${rowsText})`
                        : totals[column.key] === undefined || totals[column.key] === null
                          ? ""
                          : <bdi dir="ltr">{formatAiCell(column, totals[column.key], column.currency ?? currency)}</bdi>}
                    </td>
                  ))}
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      ) : (
        <p className="px-3 py-3 text-[13px] text-ink-3">לא נמצאו שורות לטבלה הזו.</p>
      )}
      <footer className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t px-3 py-1.5 text-[12px] text-muted-foreground">
        <span className="num">{countLine}</span>
        {hidden > 0 ? (
          <button type="button" onClick={() => setShowAll(true)} className="text-primary hover:underline">עוד {display.int(hidden)} ›</button>
        ) : null}
        {fitted ? (
          <button type="button" onClick={() => setAllColumns(true)} className="text-primary hover:underline">
            {display.int(fitted.length)} מתוך {display.int(table.columns.length)} עמודות · כל העמודות ›
          </button>
        ) : null}
        {loaded > 0 ? (
          <button
            type="button"
            className="ms-auto inline-flex items-center gap-1 rounded px-1 hover:bg-sunken"
            onClick={async () => {
              setCopied(await copyTextToClipboard(toTsv(table)));
              window.setTimeout(() => setCopied(false), 1800);
            }}
          >
            {copied ? <Check className="h-3 w-3" aria-hidden /> : <Copy className="h-3 w-3" aria-hidden />}
            {copied ? "הועתק" : "העתקה כטבלה"}
          </button>
        ) : null}
        {table.note ? <p className="basis-full"><BidiText text={table.note} /></p> : null}
        {hasDerived && !table.note?.includes("*") ? <p className="basis-full">עמודות עם * נגזרו מתיאור הפריט.</p> : null}
      </footer>
    </section>
  );
}

export function AiTableArtifacts({ tables, openHref }: { tables?: AiTableArtifact[] | null; openHref?: string | null }) {
  if (!tables?.length) return null;
  return <div className="space-y-3">{tables.slice(0, 5).map((table) => <AiTableArtifactView key={table.id} table={table} openHref={openHref} />)}</div>;
}
