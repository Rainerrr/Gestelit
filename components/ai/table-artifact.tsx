"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import * as display from "@/lib/format/display";
import { copyTextToClipboard } from "@/lib/utils/copy-to-clipboard";
import { BidiText } from "@/components/ai/answer-text";
import { ExportCard } from "@/components/ai/export-card";
import { titleFilename } from "@/lib/ai/tables/filename";
import type { AiTableArtifact, AiTableCell, AiTableColumn } from "@/lib/ai/tables/types";
import { chooseColumns, columnPriority, identityColumnIndex, isCurrencyColumn, isDateColumn, isNumericColumn, previewFor, sortPreviewRows, type PreviewTable } from "@/components/ai/table-preview";

/**
 * A table attached to an AI answer (admin spec §4.5–4.6): the kit's compact ledger look (36px rows, sunken
 * header, sticky first column, server totals on a double rule), at most 10 rows then "עוד n ›", and a ghost
 * "⤓ ייצוא" (R2: Excel is never a filled button). Job numbers link to the job drawer; a currency column formats
 * that row's money in its own currency and reads in Hebrew (ש״ח / דולר). "⤢ פתיחה כטבלה" opens /admin/ask/table/[id] (P7). Copy pastes TSV.
 * Rows come from the server's query, never from the model's text. Self-contained, so the admin dock, the sales
 * chat and any page can embed it with just `table`.
 */

type ColumnType = AiTableColumn["type"] | "id" | "integer" | "decimal" | "money" | "unit_price" | "percent" | "hours" | "datetime";
type TableWithExtras = PreviewTable & {
  /** Server-computed totals per column key (P7). */
  totals?: Record<string, AiTableCell> | null;
  currency?: string;
};

/** Rows before "הצג הכל" (owner feedback 10 Dec 2026: less density). */
const PREVIEW = 8;
/** The table note's own "updates on every download" line moves to the Excel card. */
const REFRESH_NOTE = /\s*הנתונים מתעדכנים בכל הורדה\.?/;
const isNumeric = (column: AiTableColumn) => isNumericColumn(column);

/** Job-number columns open the job drawer on עבודות. */
const JOB_LINK_KEYS = new Set(["job_number", "gestelit_job_number"]);
/** BINA work-order (PKA) columns open שחרור מ-BINA searched to that PKA (a GET; the release sheet is never opened). */
const PKA_LINK_KEYS = new Set(["work_order_id", "related_work_order_id"]);
const cellHref = (key: string, value: AiTableCell) => {
  const id = encodeURIComponent(String(value));
  if (JOB_LINK_KEYS.has(key)) return `/admin/jobs?job=${id}`;
  if (PKA_LINK_KEYS.has(key)) return `/admin/release?tab=all&q=${id}`;
  return null;
};

/** Sales answers stay in the scoped directory. Without a stable reference, show matches instead of guessing an account. */
export function salesClientRef(row: Record<string, AiTableCell>) {
  if (typeof row.client_ref === "string" && /^(?:bina:\d+|local:[a-f0-9-]{36})$/i.test(row.client_ref)) {
    return row.client_ref;
  }
  const code = String(row.customer_code ?? "").trim();
  return /^[1-9]\d*$/.test(code) ? "bina:" + code : null;
}

function salesClientHref(row: Record<string, AiTableCell>, name: string) {
  const ref = salesClientRef(row);
  if (ref) return "/sales/clients/" + encodeURIComponent(ref);
  return "/sales/clients?q=" + encodeURIComponent(name);
}

/** The row's own currency when it has a currency column; otherwise the column's, then the table's. */
const rowCurrency = (columns: AiTableColumn[], row: Record<string, AiTableCell>, fallback: string) => {
  for (const column of columns) {
    if (!isCurrencyColumn(column)) continue;
    const value = row[column.key];
    if (display.isCurrencyCode(value)) return value.trim().toUpperCase();
  }
  return fallback;
};

/** A column with its own currency (landed cost in ₪) ignores the row's currency column. */
const cellCurrency = (columns: AiTableColumn[], column: AiTableColumn, row: Record<string, AiTableCell>, fallback: string) =>
  column.fixedCurrency && column.currency ? column.currency : rowCurrency(columns, row, column.currency ?? fallback);

/**
 * One cell through lib/format/display.ts. Unknown is "—", never 0. Money reads like the page's cells: whole shekels
 * ("129,883 ₪") unless the column carries agorot (`agorot`, set when any value in it has them: invoice lines), and a
 * zero amount is "—" (the pages' convention for "no money"). Hours read h:mm, as on the screens ("5:25", not 5.41);
 * the file keeps decimal hours.
 */
export function formatAiCell(column: Pick<AiTableColumn, "type"> & Partial<Pick<AiTableColumn, "key" | "label" | "currency">>, value: AiTableCell, currency = "ILS", options: { agorot?: boolean } = {}): string {
  if (value === null || value === undefined || value === "") return display.DASH;
  const type = column.type as ColumnType;
  if (column.key !== undefined && column.label !== undefined && isCurrencyColumn({ key: column.key, label: column.label })) {
    return display.currencyLabel(value);
  }
  if (typeof value === "number") {
    if (type === "money") {
      if (value === 0) return display.DASH;
      return options.agorot === false ? display.money(value, currency) : display.money2(value, currency);
    }
    if (type === "unit_price") return display.unitPrice(value, currency);
    if (type === "percent") return display.pct(Math.abs(value) <= 1 ? value * 100 : value);
    if (type === "integer") return display.int(value);
    if (type === "id") return display.id(value);
    if (type === "hours") return display.hm(value * 60);
    return display.qty(value);
  }
  if (type === "date" || type === "datetime") {
    if (/^\d{4}-\d{2}-\d{2}/.test(value)) return type === "datetime" ? display.dateTime(value) : display.date(value);
  }
  return String(value);
}

/** Does this money column carry agorot anywhere (rows or total)? Then every cell shows them, so the rows add up. */
const agorotIn = (table: AiTableArtifact, column: AiTableColumn) => {
  if (column.type !== "money") return undefined;
  const totals = (table as TableWithExtras).totals ?? null;
  const values = [...table.previewRows.map((row) => row[column.key]), totals?.[column.key]];
  return values.some((value) => typeof value === "number" && Math.abs(Math.round(value * 100) - Math.round(value) * 100) > 0);
};

/* ---------- Narrow surfaces (the 400px dock, the phone sheet) ----------
 * When every column does not fit, the preview keeps the columns the question is about (components/ai/table-preview.ts:
 * the table's declared preview, its kind's profile, then generic rules). "כל העמודות" and "⤢ פתיחה כטבלה" show the
 * rest; the file always has them all. */

const CHAR_PX = 7;
/** px-2 on both sides in a fitted preview. */
const CELL_PAD = 16;
/** Text columns in a fitted preview cap at this width and truncate (the full text is the cell's title). */
const TEXT_CAP = 120;

export { columnPriority, identityColumnIndex };

/**
 * The columns to show in `width` px, in display order (identity first). null = all fit.
 * Widths are estimated from the header and the formatted preview values.
 */
export function fitColumns(table: AiTableArtifact, width: number, currency = "ILS", question?: string | null): AiTableColumn[] | null {
  const extras = table as TableWithExtras;
  const totals = extras.totals ?? null;
  const sample = table.previewRows.slice(0, PREVIEW);
  const identity = identityColumnIndex(table.columns, previewFor(extras));
  const estimate = (column: AiTableColumn, index: number) => {
    // A fitted header wraps onto two lines, so it needs only its longest word (or half its length).
    const label = column.label + (column.derived ? " *" : "");
    let longest = Math.max(...label.split(/\s+/).map((word) => word.length), Math.ceil(label.length / 2));
    const agorot = agorotIn(table, column);
    for (const row of sample) longest = Math.max(longest, formatAiCell(column, row[column.key], cellCurrency(table.columns, column, row, currency), { agorot }).length);
    if (totals && totals[column.key] !== null && totals[column.key] !== undefined) longest = Math.max(longest, formatAiCell(column, totals[column.key], column.currency ?? currency, { agorot }).length);
    // The identity column also carries the totals label ("סה״כ" when fitted; the row count is in the footer).
    if (index === identity && totals) longest = Math.max(longest, 4);
    const px = longest * CHAR_PX + CELL_PAD;
    return !isNumeric(column) && column.type !== "id" && !isDateColumn(column) ? Math.min(px, TEXT_CAP) : px;
  };
  const widths = table.columns.map(estimate);
  return chooseColumns({ table: extras, width, widths, question, sample });
}

/** The identity cell may grow to this width when the figures leave room ("יבוא-2026-02 (דמה)" whole, not "(ד…"). */
const IDENTITY_CAP = 168;
/** Text cells never narrow below this (about 8 Hebrew letters before the "…"). */
const TEXT_MIN = 64;

/**
 * Max px per text cell in a fitted preview: the room the figures, dates and codes leave, shared by the text columns,
 * so a preview that must keep 5 columns (date · supplier · item · quantity · amount) narrows its text instead of
 * scrolling sideways. The identity text gets up to IDENTITY_CAP, the others up to TEXT_CAP.
 */
export function fittedTextCaps(table: AiTableArtifact, columns: AiTableColumn[], width: number, currency = "ILS"): Record<string, number> {
  const sample = table.previewRows.slice(0, PREVIEW);
  const isText = (column: AiTableColumn) => !isNumeric(column) && column.type !== "id" && !isDateColumn(column);
  const fixed = columns.filter((column) => !isText(column)).reduce((sum, column) => {
    const agorot = agorotIn(table, column);
    let longest = Math.max(...column.label.split(/\s+/).map((word) => word.length), Math.ceil(column.label.length / 2));
    for (const row of sample) longest = Math.max(longest, formatAiCell(column, row[column.key], cellCurrency(table.columns, column, row, currency), { agorot }).length);
    return sum + longest * CHAR_PX + CELL_PAD;
  }, 0);
  const texts = columns.filter(isText);
  if (!texts.length) return {};
  // 12px for the section border, the sticky identity edge and the browser's rounding of wrapped headers.
  const share = Math.floor((width - fixed - 12) / texts.length);
  return Object.fromEntries(texts.map((column, index) => [column.key, Math.max(TEXT_MIN, Math.min(index === 0 && column === columns[0] ? IDENTITY_CAP : TEXT_CAP, share))]));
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
export function AiTableArtifactView({ table, openHref, question, className, full = false, embedded = false, selectedClient }: {
  selectedClient?: string;
  table: AiTableArtifact;
  now?: number;
  openHref?: string | null;
  /** The question this table answers: a column it names is always in the narrow preview. */
  question?: string | null;
  className?: string;
  /** The "⤢ פתיחה כטבלה" view of a table without its own page (sales): every column and every loaded row. */
  full?: boolean;
  /** Inside a chart card ("גרף · טבלה"): no frame of its own. */
  embedded?: boolean;
}) {
  const [showAll, setShowAll] = useState(full);
  const [allColumns, setAllColumns] = useState(full);
  const [expanded, setExpanded] = useState(false);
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

  const loaded = table.previewRows.length;
  // An empty result has nothing to fit, open or download: it is one line, not a table frame with "0 שורות".
  const fitted = !allColumns && width && loaded > 0 ? fitColumns(table, width, currency, question) : null;
  const columns = fitted ?? table.columns;
  const textCaps = fitted && width ? fittedTextCaps(table, fitted, width, currency) : {};
  // A fit that kept every column has nothing more to offer under "כל העמודות".
  const columnsHidden = Boolean(fitted && fitted.length < table.columns.length);
  // The phone sheet (≈356px): tighter cell padding so a 4-column comparison fits without clipping its last column.
  const narrowPad = Boolean(fitted && width && width < 380);
  const agorot = Object.fromEntries(table.columns.map((column) => [column.key, agorotIn(table, column)]));
  // The preview reads in the order that answers the question (most late first, lowest % of standard first …).
  const { rows: ordered, sortedBy } = sortPreviewRows(extras);
  const rows = showAll ? ordered : ordered.slice(0, PREVIEW);
  const hidden = loaded - rows.length;
  const hasDerived = table.columns.some((column) => column.derived);
  // A totals row shows only when a shown column has a figure (mixed currencies leave every money total empty; a bare
  // "סה״כ" with nothing beside it is noise).
  const rawTotals = extras.totals ?? null;
  const totals = rawTotals && columns.some((column, index) => index > 0 && rawTotals[column.key] !== null && rawTotals[column.key] !== undefined) ? rawTotals : null;
  // Sales tables (/api/sales/…) have no admin table page (and no job drawer links).
  const adminTable = table.downloadUrl.startsWith("/api/admin/");
  const tableHref = openHref === undefined ? (table.downloadUrl.startsWith("/api/admin/") ? `/admin/ask/table/${encodeURIComponent(table.id)}` : null) : openHref;
  const rowsText = display.countNoun(table.totalRows, "שורה אחת", "שורות");
  // When the note already says what the file holds ("הקובץ והטבלה המלאה כוללים את 18 השורות" under a 3-bucket
  // summary), the count line does not add a second, different claim about the file.
  const noteNamesFile = Boolean(table.note && /הקובץ/.test(table.note));
  const countLine = rows.length < table.totalRows
    ? `מוצגות ${display.int(rows.length)} מתוך ${display.int(table.totalRows)}${table.truncated || noteNamesFile ? "" : " · הקובץ כולל את כולן"}`
    : noteNamesFile ? rowsText : table.totalRows === 1 ? "שורה אחת · הקובץ כולל אותה" : `${rowsText}${table.totalRows ? " · הקובץ כולל את כולן" : ""}`;
  const note = table.note?.replace(REFRESH_NOTE, "").trim() || null;

  return (
    <section data-sheet-table ref={surfaceRef} dir="rtl" aria-label={table.title} className={cn(embedded ? "" : "overflow-hidden rounded-2xl border bg-card shadow-sm", className)}>
      <header hidden={Boolean(embedded && selectedClient)} className={cn(embedded && selectedClient ? "hidden" : "flex flex-wrap items-center gap-2", embedded ? "pb-2" : "border-b px-3 py-2")}>
        <h4 className="min-w-0 flex-1 truncate text-[14px] font-semibold" title={table.title}><BidiText text={table.title} /></h4>

        {tableHref && loaded > 0 ? (
          <Button asChild variant="ghost" size="sm" className="h-10 px-2 text-[13px]">
            <Link href={tableHref}>⤢ פתיחה כטבלה</Link>
          </Button>
        ) : !selectedClient && !full && loaded > 0 ? (
          // A table without its own page (the sales chat): the same "⤢ פתיחה כטבלה", as a wide view of every column.
          <Button type="button" variant="ghost" size="sm" className="h-10 px-2 text-[13px]" onClick={() => setExpanded(true)}>⤢ פתיחה כטבלה</Button>
        ) : null}
      </header>
      {loaded > 0 ? (
        <div className={cn("overflow-x-auto overscroll-x-contain", embedded && "rounded-md border")} tabIndex={0} role="region" aria-label={`תצוגה מקדימה: ${table.title}`}>
          <table className={cn("w-full border-collapse text-[14px]", !fitted && "min-w-max")}>
            <thead className="bg-sunken">
              <tr className="border-b border-rule-strong">
                {columns.map((column, index) => (
                  <th
                    key={column.key}
                    scope="col"
                    title={column.derived ? "נגזר מתיאור הפריט" : undefined}
                    className={cn("h-9 text-[13px] font-semibold text-muted-foreground", fitted ? cn(narrowPad ? "px-1.5" : "px-2", "py-1 leading-4") : "whitespace-nowrap px-2.5", isNumeric(column) ? "text-end" : "text-start", index === 0 && "sticky start-0 bg-sunken")}
                  >
                    {/* Hours read h:mm on screen, so the unit in the header says so ("השבתה (ש:ד)"); the file keeps (ש׳). */}
                    {column.type === "hours" ? column.label.replace(/\((?:ש׳|שעות)\)/, "(ש:ד)") : column.label}{column.derived ? " *" : ""}
                    {sortedBy?.key === column.key ? <span aria-label={sortedBy.dir === "desc" ? "ממוין מהגבוה לנמוך" : "ממוין מהנמוך לגבוה"} className="ms-0.5 text-ink-3">{sortedBy.dir === "desc" ? "↓" : "↑"}</span> : null}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((row, rowIndex) => (
                <tr key={rowIndex} data-current-client={selectedClient && salesClientRef(row) === selectedClient ? "true" : undefined} className="h-10 hover:bg-sunken">
                  {columns.map((column, index) => {
                    const value = row[column.key];
                    const text = formatAiCell(column, value, cellCurrency(table.columns, column, row, currency), { agorot: agorot[column.key] });
                    const customerHref = table.downloadUrl.startsWith("/api/sales/") && column.key === "customer_name" && text !== display.DASH
                      ? salesClientHref(row, text) : null;
                    const jobHref = adminTable && text !== display.DASH ? cellHref(column.key, value) : null;
                    return (
                      <td
                        key={column.key}
                        title={typeof value === "string" ? value : undefined}
                        style={fitted && textCaps[column.key] ? { maxWidth: textCaps[column.key] } : undefined}
                        className={cn(fitted ? (narrowPad ? "px-1.5" : "px-2") : "px-2.5", isNumeric(column) ? "whitespace-nowrap text-end num" : cn(fitted ? (textCaps[column.key] ? "" : "max-w-[7.5rem]") : "max-w-[16rem]", "truncate text-start"), index === 0 && "sticky start-0 bg-card", text === display.DASH && "text-ink-3")}
                      >
                        {customerHref ? (
                          <Link href={customerHref} className="inline-flex min-h-11 max-w-full items-center font-semibold text-primary underline decoration-primary/40 underline-offset-4">
                            <bdi className="truncate">{text}</bdi>
                          </Link>
                        ) : jobHref ? (
                          <Link href={jobHref} className="inline-flex min-h-10 items-center font-semibold text-primary underline decoration-primary/40 underline-offset-4"><bdi dir="ltr">{text}</bdi></Link>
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
                    <td key={column.key} className={cn(fitted ? (narrowPad ? "px-1.5" : "px-2") : "px-2.5", isNumeric(column) ? "whitespace-nowrap text-end num" : "whitespace-nowrap text-start", index === 0 && "sticky start-0 bg-sunken")}>
                      {index === 0 && (totals[column.key] === undefined || totals[column.key] === null)
                        ? (fitted ? "סה״כ" : `סה״כ (${rowsText})`)
                        : totals[column.key] === undefined || totals[column.key] === null
                          ? ""
                          : <bdi dir="ltr">{formatAiCell(column, totals[column.key], column.currency ?? currency, { agorot: agorot[column.key] })}</bdi>}
                    </td>
                  ))}
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      ) : (
        <p className="px-3 py-3 text-[13px] text-ink-3">לא נמצאו רשומות מתאימות. נסו להרחיב את טווח התאריכים או לשנות את תנאי החיפוש.</p>
      )}
      {loaded > 0 ? <footer className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted-foreground", embedded ? "pt-2" : "border-t px-3 py-2")}>
        {rows.length < table.totalRows || table.truncated ? <span className="num">{countLine}</span> : null}
        {hidden > 0 ? (
          <button type="button" onClick={() => setShowAll(true)} className="font-medium text-primary hover:underline">הצג הכל ({display.int(loaded)})</button>
        ) : showAll && loaded > PREVIEW && !full ? (
          <button type="button" onClick={() => setShowAll(false)} className="text-primary hover:underline">הצג פחות</button>
        ) : null}
        {columnsHidden && fitted ? (
          <button type="button" onClick={() => setAllColumns(true)} className="text-primary hover:underline">
            {display.int(fitted.length)} מתוך {display.int(table.columns.length)} עמודות · כל העמודות ›
          </button>
        ) : null}
        {loaded > 0 ? (
          <button
            type="button"
            className="inline-flex min-h-9 items-center gap-1 rounded px-1 text-[13px] hover:bg-sunken"
            onClick={async () => {
              setCopied(await copyTextToClipboard(toTsv(table)));
              window.setTimeout(() => setCopied(false), 1800);
            }}
          >
            {copied ? <Check className="h-3 w-3" aria-hidden /> : <Copy className="h-3 w-3" aria-hidden />}
            {copied ? "הועתק" : "העתקה כטבלה"}
          </button>
        ) : null}
        {note ? <p className="basis-full"><BidiText text={note.replace(/(^|[^\d.,])1 שורות/g, "$1שורה אחת")} /></p> : null}
        {hasDerived && !table.note?.includes("*") ? <p className="basis-full">עמודות עם * נגזרו מתיאור הפריט.</p> : null}
        <ExportCard
          compact
          className={full || table.truncated || rows.length < table.totalRows ? "press-download mt-1 basis-full" : "press-download press-chart-export ms-auto"}
          href={table.downloadUrl}
          filename={table.filename ?? titleFilename(table.title)}
          rows={table.totalRows}
          columns={table.columns.length}
          note={full ? "מתעדכן בכל הורדה" : undefined}
        />
      </footer> : null}
      {expanded ? <ExpandedTable table={table} open={expanded} onOpenChange={setExpanded} /> : null}
    </section>
  );
}

function ExpandedTable({ table, open, onOpenChange }: { table: AiTableArtifact; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir="rtl" className="max-h-[90vh] w-[min(96vw,72rem)] max-w-none overflow-y-auto p-4">
        <DialogTitle className="sr-only">{table.title}</DialogTitle>
        <AiTableArtifactView table={table} openHref={null} full />
      </DialogContent>
    </Dialog>
  );
}

export function AiTableArtifacts({ tables, openHref, question }: { tables?: AiTableArtifact[] | null; openHref?: string | null; question?: string | null }) {
  if (!tables?.length) return null;
  return <div className="space-y-3">{tables.slice(0, 5).map((table) => <AiTableArtifactView key={table.id} table={table} openHref={openHref} question={question} />)}</div>;
}
