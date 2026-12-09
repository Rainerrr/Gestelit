"use client";

import { useState } from "react";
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
 * header, sticky first column, server totals on a double rule), at most 10 rows then "עוד n ›", and the dock's
 * only filled button: "⤓ ייצוא ל-Excel". "⤢ פתיחה כטבלה" opens /admin/ask/table/[id] (P7). Copy pastes TSV.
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

/** One cell through lib/format/display.ts. Unknown is "—", never 0. */
export function formatAiCell(column: Pick<AiTableColumn, "type">, value: AiTableCell, currency = "ILS"): string {
  if (value === null || value === undefined || value === "") return display.DASH;
  const type = column.type as ColumnType;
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

const isExpired = (table: AiTableArtifact, now: number) => Boolean(table.expiresAt && Date.parse(table.expiresAt) <= now);

const toTsv = (table: AiTableArtifact) =>
  [table.columns.map((column) => column.label).join("\t"), ...table.previewRows.map((row) => table.columns.map((column) => {
    const value = row[column.key];
    return value === null || value === undefined ? "" : String(value).replace(/[\t\n]/g, " ");
  }).join("\t"))].join("\n");

export function AiTableArtifactView({ table, now, openHref, className }: { table: AiTableArtifact; now?: number; openHref?: string | null; className?: string }) {
  // Expiry is judged once per mount; a reopened conversation shows an old link as expired (TTL removal is P7).
  const [mountedAt] = useState(() => Date.now());
  const [showAll, setShowAll] = useState(false);
  const [copied, setCopied] = useState(false);
  const extras = table as TableWithExtras;
  const currency = extras.currency ?? "ILS";
  const expired = isExpired(table, now ?? mountedAt);
  const loaded = table.previewRows.length;
  const rows = showAll ? table.previewRows : table.previewRows.slice(0, PREVIEW);
  const hidden = loaded - rows.length;
  const hasDerived = table.columns.some((column) => column.derived);
  const totals = extras.totals ?? null;
  // Sales tables (/api/sales/…) have no admin table page.
  const tableHref = openHref === undefined ? (table.downloadUrl.startsWith("/api/admin/") ? `/admin/ask/table/${encodeURIComponent(table.id)}` : null) : openHref;
  const countLine = loaded < table.totalRows
    ? `מוצגות ${display.int(loaded)} מתוך ${display.int(table.totalRows)}${table.truncated ? "" : " · הקובץ כולל את כולן"}`
    : `${display.int(table.totalRows)} שורות${table.totalRows ? " · הקובץ כולל את כולן" : ""}`;

  return (
    <section dir="rtl" aria-label={table.title} className={cn("overflow-hidden rounded-lg border bg-card", className)}>
      <header className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <h4 className="min-w-0 flex-1 truncate text-[13px] font-semibold" title={table.title}><BidiText text={table.title} /></h4>
        <span className="num text-[12px] text-muted-foreground">{display.int(table.totalRows)} שורות</span>
        {tableHref && !expired ? (
          <Button asChild variant="ghost" size="sm" className="h-8 px-2 text-[12px]">
            <Link href={tableHref}>⤢ פתיחה כטבלה</Link>
          </Button>
        ) : null}
        {expired ? (
          <span className="text-[12px] text-muted-foreground">הקישור פג. שאלו שוב כדי לבנות את הטבלה מחדש.</span>
        ) : (
          <Button asChild size="sm" className="h-8 gap-1.5 px-3 text-[12px]">
            <a href={table.downloadUrl} download aria-label="הורדה ל-Excel">
              <span aria-hidden>⤓</span>
              ייצוא ל-Excel
            </a>
          </Button>
        )}
      </header>
      {loaded > 0 ? (
        <div className="overflow-x-auto overscroll-x-contain" tabIndex={0} role="region" aria-label={`תצוגה מקדימה: ${table.title}`}>
          <table className="w-full min-w-max border-collapse text-[13px]">
            <thead className="bg-sunken">
              <tr className="border-b border-rule-strong">
                {table.columns.map((column, index) => (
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
                  {table.columns.map((column, index) => {
                    const value = row[column.key];
                    const text = formatAiCell(column, value, currency);
                    return (
                      <td
                        key={column.key}
                        title={typeof value === "string" ? value : undefined}
                        className={cn("px-2.5", isNumeric(column) ? "whitespace-nowrap text-end num" : "max-w-[16rem] truncate text-start", index === 0 && "sticky start-0 bg-card", text === display.DASH && "text-ink-3")}
                      >
                        {isNumeric(column) ? <bdi dir="ltr">{text}</bdi> : <BidiText text={text} />}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
            {totals ? (
              <tfoot className="rule-double bg-sunken font-semibold">
                <tr className="h-9">
                  {table.columns.map((column, index) => (
                    <td key={column.key} className={cn("px-2.5", isNumeric(column) ? "whitespace-nowrap text-end num" : "text-start", index === 0 && "sticky start-0 bg-sunken")}>
                      {index === 0 && (totals[column.key] === undefined || totals[column.key] === null)
                        ? `סה״כ (${display.int(table.totalRows)} שורות)`
                        : totals[column.key] === undefined || totals[column.key] === null
                          ? ""
                          : <bdi dir="ltr">{formatAiCell(column, totals[column.key], currency)}</bdi>}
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
