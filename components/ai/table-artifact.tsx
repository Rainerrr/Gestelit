"use client";

import { useState } from "react";
import { Download, Table2 } from "lucide-react";
import { BidiText } from "./answer-text";
import type { AiTableArtifact, AiTableCell, AiTableColumn } from "@/lib/ai/tables/types";

/**
 * A table attached to an AI answer (B5 / A5): a compact scrollable preview and
 * a "הורדה ל-Excel" link. Self-contained, no context needed, so the admin chat,
 * the sales chat and any rebuilt sales screen can embed it with just `table`.
 * The preview rows come from the server's query, never from the model's text.
 */
const numberFormat = new Intl.NumberFormat("he-IL", { maximumFractionDigits: 2 });

export function formatTableCell(column: Pick<AiTableColumn, "type">, value: AiTableCell): string {
  if (value === null || value === undefined || value === "") return "—";
  if (column.type === "number" && typeof value === "number") return numberFormat.format(value);
  if (column.type === "date" && typeof value === "string") {
    const day = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
    if (day) return `${Number(day[3])}.${Number(day[2])}.${day[1]}`;
  }
  return String(value);
}

const isExpired = (table: AiTableArtifact, now: number) => Boolean(table.expiresAt && Date.parse(table.expiresAt) <= now);

export function AiTableArtifactView({ table, now }: { table: AiTableArtifact; now?: number }) {
  // Expiry is judged once per mount; a reopened conversation shows an old link as expired.
  const [mountedAt] = useState(() => Date.now());
  const shown = table.previewRows.length;
  const expired = isExpired(table, now ?? mountedAt);
  const hasDerived = table.columns.some((column) => column.derived);
  return (
    <section dir="rtl" aria-label={table.title} className="mt-3 overflow-hidden rounded-xl border border-border bg-card">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <Table2 size={15} className="shrink-0 text-primary" aria-hidden />
          <h4 className="min-w-0 truncate text-xs font-semibold" title={table.title}><BidiText text={table.title} /></h4>
        </div>
        {expired ? (
          <span className="text-[11px] text-muted-foreground">הקישור פג. שאלו שוב כדי לבנות את הטבלה מחדש.</span>
        ) : (
          <a
            href={table.downloadUrl}
            download
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-medium hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <Download size={14} aria-hidden />
            הורדה ל-Excel
          </a>
        )}
      </header>
      {shown > 0 ? (
        <div className="max-h-72 overflow-auto overscroll-contain" tabIndex={0} role="region" aria-label={`תצוגה מקדימה: ${table.title}`}>
          <table className="w-full min-w-max border-collapse text-right text-xs">
            <thead className="sticky top-0 z-10 bg-secondary">
              <tr>
                {table.columns.map((column) => (
                  <th key={column.key} scope="col" className="whitespace-nowrap border-b border-border px-2.5 py-1.5 font-semibold" title={column.derived ? "נגזר מתיאור הפריט" : undefined}>
                    {column.label}{column.derived ? " *" : ""}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.previewRows.map((row, index) => (
                <tr key={index} className="border-b border-border/60 last:border-0 even:bg-muted/30">
                  {table.columns.map((column) => (
                    <td key={column.key} className={column.type === "number" ? "whitespace-nowrap px-2.5 py-1.5 tabular-nums" : "max-w-[18rem] truncate px-2.5 py-1.5"} title={typeof row[column.key] === "string" ? String(row[column.key]) : undefined}>
                      {column.type === "number" ? <bdi dir="ltr">{formatTableCell(column, row[column.key])}</bdi> : <BidiText text={formatTableCell(column, row[column.key])} />}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="px-3 py-3 text-xs text-muted-foreground">לא נמצאו שורות לטבלה הזו.</p>
      )}
      <footer className="space-y-0.5 border-t border-border px-3 py-1.5 text-[11px] leading-5 text-muted-foreground">
        <p>{shown < table.totalRows ? `מוצגות ${shown} מתוך ${table.totalRows} שורות${table.truncated ? "" : "; הקובץ כולל את כולן"}.` : `${table.totalRows} שורות.`}</p>
        {table.note && <p><BidiText text={table.note} /></p>}
        {hasDerived && !table.note?.includes("*") && <p>עמודות עם * נגזרו מתיאור הפריט.</p>}
      </footer>
    </section>
  );
}

export function AiTableArtifacts({ tables }: { tables?: AiTableArtifact[] | null }) {
  if (!tables?.length) return null;
  return <>{tables.slice(0, 5).map((table) => <AiTableArtifactView key={table.id} table={table} />)}</>;
}
