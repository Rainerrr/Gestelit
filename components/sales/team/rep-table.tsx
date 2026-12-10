"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, ChevronLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, InlineError, SkeletonRows } from "@/components/sales/ui/states";
import { UnavailableValue } from "@/components/sales/ui/cells";
import { toneDot, toneText, tokens } from "@/components/sales/ui/tokens";
import { cn } from "@/lib/utils";
import { count, money } from "@/lib/sales/format";
import { RepMobileRow } from "./rep-mobile-row";
import { activityHref, sortValue, splitInvoiced, type MetricKey, type TeamData, type TeamPeriod, type TeamRep } from "./use-team-data";

/**
 * Rep table (spec §4.8). Desktop ≥1024: one row per rep, every number its own filtered link into the team activity
 * table (aria "{n} שיחות של {rep}"), sticky total row, sortable headers (default פעילויות desc). Below 1200px the
 * channel columns (שיחות · פגישות · מיילים) collapse into one cell "41 · 5 · 6" headed "שיחות · פגישות · מיילים". Columns whose source is
 * unavailable (null) are not rendered. Phone (<1024): RepMobileRow list.
 */

type ColumnKey = MetricKey | "name" | "breakdown" | "winRate" | "invoiced";

type Column = {
  key: ColumnKey;
  header: string;
  /** aria noun for "{n} {noun} של {rep}". */
  noun?: string;
  width: number | string;
  /** Tailwind visibility for the channel collapse. */
  visibility?: string;
  /** Tooltip explaining how the value is computed. */
  hint?: string;
};

const CHANNEL = "hidden min-[1200px]:table-cell";
const COLLAPSED = "table-cell min-[1200px]:hidden";

function buildColumns(data: TeamData): Column[] {
  const { columns } = data;
  const list: (Column | false)[] = [
    { key: "name", header: "נציג", width: "auto" },
    { key: "activities", header: "פעילויות", noun: "פעילויות", width: 76 },
    { key: "call", header: "שיחות", noun: "שיחות", width: 64, visibility: CHANNEL },
    { key: "meeting", header: "פגישות", noun: "פגישות", width: 64, visibility: CHANNEL },
    { key: "email", header: "מיילים", noun: "מיילים", width: 64, visibility: CHANNEL },
    { key: "breakdown", header: "שיחות · פגישות · מיילים", width: 132, visibility: COLLAPSED },
    columns.outcomes && { key: "meeting_set", header: "פגישות שנקבעו", noun: "פגישות שנקבעו", width: 76 },
    columns.outcomes && { key: "quote_sent", header: "הצעות", noun: "הצעות שנשלחו", width: 64 },
    columns.outcomes && { key: "won", header: "נסגרו", noun: "נסגרו", width: 60 },
    columns.outcomes && { key: "lost", header: "לא נסגרו", noun: "לא נסגרו", width: 64 },
    columns.winRate && { key: "winRate", header: "אחוז זכייה", width: 72, hint: "נסגרו מתוך נסגרו + לא נסגרו, בתקופה שנבחרה" },
    columns.invoiced && { key: "invoiced", header: "חשבוניות", width: 112 },
    columns.overdue && { key: "overdue", header: "באיחור", noun: "חזרות באיחור", width: 64 },
  ];
  return list.filter((column): column is Column => Boolean(column));
}

/** The name column's floor: below it the fixed layout would squeeze the rep names to nothing. */
const NAME_MIN = 150;
/** Dropped first when the table is narrower than its columns (the Excel export keeps them all). */
const DROP_ORDER: ColumnKey[] = ["meeting_set", "winRate", "lost", "quote_sent"];
const fixedWidth = (columns: Column[]) => columns.reduce((sum, column) => sum + (typeof column.width === "number" ? column.width : 0), 0);

/**
 * Columns that fit the table's own width (not the viewport): with the ✦ dock open the page is ~400px narrower
 * than the window, so a viewport breakpoint would keep every column and squeeze the names out. Null width
 * (first paint) keeps the viewport classes.
 */
export function fitColumns(columns: Column[], width: number | null): Column[] {
  if (width === null) return columns;
  const plain = columns.map((column) => ({ ...column, visibility: undefined }));
  const full = plain.filter((column) => column.key !== "breakdown");
  if (fixedWidth(full) + NAME_MIN <= width) return full;
  let collapsed = plain.filter((column) => !["call", "meeting", "email"].includes(column.key));
  for (const key of DROP_ORDER) {
    if (fixedWidth(collapsed) + NAME_MIN <= width) break;
    collapsed = collapsed.filter((column) => column.key !== key);
  }
  return collapsed;
}

/** Width of the element passed to `setElement` (a callback ref), tracked with a ResizeObserver. */
function useElementWidth() {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => setWidth(Math.round(entries[0]?.contentRect.width ?? element.clientWidth)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return [setElement, width] as const;
}

const linkClass = cn("inline-flex min-h-8 min-w-8 items-center justify-center rounded px-1 tabular-nums hover:bg-accent hover:underline", tokens.focusRing);

/** A number cell: its own filtered link (when the rep has an id and the value is known). */
export function MetricLink({ rep, metric, period, noun, className, children }: {
  rep: TeamRep;
  metric: MetricKey;
  period: TeamPeriod;
  noun: string;
  className?: string;
  children?: ReactNode;
}) {
  const value = rep[metric as keyof TeamRep] as number | null;
  if (value === null || value === undefined) return <UnavailableValue />;
  const isTotal = Boolean(rep.total);
  if (!rep.id && !isTotal) return <span className={cn("tabular-nums", className)}>{children ?? count(value)}</span>;
  const label = isTotal ? `${count(value)} ${noun}, סה״כ` : `${count(value)} ${noun} של ${rep.name}`;
  return (
    <Link href={activityHref(period, rep.id, metric)} aria-label={label} title={label} className={cn(linkClass, className)}>
      {children ?? count(value)}
    </Link>
  );
}

function OverdueValue({ rep, period }: { rep: TeamRep; period: TeamPeriod }) {
  const late = (rep.overdue ?? 0) > 0;
  return (
    <MetricLink rep={rep} metric="overdue" period={period} noun="חזרות באיחור" className={cn("gap-1", late && toneText.danger)}>
      {count(rep.overdue)}
      {late ? <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full", toneDot.danger)} /> : null}
    </MetricLink>
  );
}

function InvoicedValue({ rep }: { rep: TeamRep }) {
  const split = splitInvoiced(rep.invoiced);
  if (!rep.invoiced) return <UnavailableValue />;
  // No invoices in the period: a dash, never a bold "0 ₪" (§1.9).
  if (!split) return <span className="text-muted-foreground" title="אין חשבוניות בתקופה">—</span>;
  const others = split.others.map((row) => money(row.amount, row.currency)).join(" · ");
  return (
    <span className="tabular-nums" title={others || undefined}>
      {money(split.primary.amount, split.primary.currency)}
      {split.others.length ? <span className="ms-1 text-[12px] text-muted-foreground">+{split.others.length}</span> : null}
    </span>
  );
}

function Breakdown({ rep, period }: { rep: TeamRep; period: TeamPeriod }) {
  return (
    <span className="inline-flex items-center gap-0.5" title="שיחות · פגישות · מיילים">
      <MetricLink rep={rep} metric="call" period={period} noun="שיחות" />
      <span aria-hidden className="text-muted-foreground">·</span>
      <MetricLink rep={rep} metric="meeting" period={period} noun="פגישות" />
      <span aria-hidden className="text-muted-foreground">·</span>
      <MetricLink rep={rep} metric="email" period={period} noun="מיילים" />
    </span>
  );
}

function Cell({ column, rep, period }: { column: Column; rep: TeamRep; period: TeamPeriod }) {
  switch (column.key) {
    case "name": {
      if (!rep.id) return <span className="truncate font-semibold">{rep.name}</span>;
      return (
        <Link
          href={activityHref(period, rep.id)}
          className={cn("flex min-h-8 min-w-0 items-center gap-1 font-medium hover:underline", tokens.focusRing)}
        >
          <span className="truncate">{rep.name}</span>
          <ChevronLeft className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        </Link>
      );
    }
    case "breakdown": return <Breakdown rep={rep} period={period} />;
    case "winRate": {
      if (rep.winRate === null) return <span className="text-muted-foreground" title="אין עסקאות שנסגרו בתקופה">—</span>;
      return <span className="tabular-nums" title={`${count(rep.won)} מתוך ${count((rep.won ?? 0) + (rep.lost ?? 0))}`}>{Math.round(rep.winRate)}%</span>;
    }
    case "invoiced": return <InvoicedValue rep={rep} />;
    case "overdue": return <OverdueValue rep={rep} period={period} />;
    default: return <MetricLink rep={rep} metric={column.key} period={period} noun={column.noun ?? column.header} />;
  }
}

export type RepSort = { key: string; dir: "asc" | "desc" };

export function RepTable({ data, period, loading, error, onRetry, emptyAction }: {
  data: TeamData | undefined;
  period: TeamPeriod;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  emptyAction?: ReactNode;
}) {
  const [sort, setSort] = useState<RepSort>({ key: "activities", dir: "desc" });
  const [setTableBox, tableWidth] = useElementWidth();

  const reps = useMemo(() => {
    if (!data) return [];
    const factor = sort.dir === "asc" ? 1 : -1;
    return [...data.reps].sort((a, b) => {
      const left = sortValue(a, sort.key);
      const right = sortValue(b, sort.key);
      if (typeof left === "string" || typeof right === "string") return String(left).localeCompare(String(right), "he") * factor;
      return (left - right) * factor || a.name.localeCompare(b.name, "he");
    });
  }, [data, sort]);

  if (error && !data) return <InlineError text={error} onRetry={onRetry} />;

  if (loading && !data) {
    return (
      <div className={tokens.surface}>
        <div className="max-lg:hidden"><SkeletonRows count={6} variant="table" /></div>
        <div className="lg:hidden"><SkeletonRows count={6} variant="item" /></div>
      </div>
    );
  }

  if (!data) return null;
  if (data.reps.length === 0) return <div className={tokens.surface}><EmptyState text="אין פעילות בתקופה" action={emptyAction} /></div>;

  const columns = fitColumns(buildColumns(data), tableWidth);
  const handleSort = (key: string) =>
    setSort((current) => ({ key, dir: current.key === key && current.dir === "desc" ? "asc" : key === "name" ? "asc" : "desc" }));

  return (
    <>
      {error ? <InlineError text={error} onRetry={onRetry} /> : null}

      {/* Desktop table. No overflow wrapper: the header and total rows stick to the window scroll. */}
      <div ref={setTableBox} className={cn("max-lg:hidden", tokens.surface)}>
        <table className="w-full table-fixed border-collapse text-sm">
          <caption className="sr-only">נציגים</caption>
          <thead className="sticky top-14 z-10 bg-card">
            <tr className="border-b border-border">
              {columns.map((column) => {
                const active = sort.key === column.key;
                return (
                  <th
                    key={column.key}
                    scope="col"
                    aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}
                    style={{ width: typeof column.width === "number" ? `${column.width}px` : undefined }}
                    className={cn("h-10 px-2 text-[12px] font-medium leading-4 text-muted-foreground", column.key === "name" ? "ps-3 text-start" : "text-center", column.visibility)}
                  >
                    <button
                      type="button"
                      onClick={() => handleSort(column.key)}
                      title={column.hint}
                      className={cn("inline-flex items-center gap-1 rounded text-balance hover:text-foreground", active && "text-foreground", tokens.focusRing)}
                    >
                      {/* One line, in the cell's order (the three numbers below read שיחות · פגישות · מיילים). */}
                      {column.key === "breakdown" ? <span className="whitespace-nowrap text-[11px]">{column.header}</span> : column.header}
                      {active ? (sort.dir === "asc" ? <ArrowUp className="h-3 w-3 shrink-0" aria-hidden /> : <ArrowDown className="h-3 w-3 shrink-0" aria-hidden />) : null}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className={tokens.rowDivider}>
            {reps.map((rep) => (
              <tr key={rep.id ?? rep.name} className="h-11 align-middle tabular-nums hover:bg-accent/40">
                {columns.map((column) => (
                  <td key={column.key} className={cn("px-2 py-1", column.key === "name" ? "truncate ps-3 text-start" : "text-center", column.visibility)}>
                    <Cell column={column} rep={rep} period={period} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          <tfoot className="sticky bottom-0 z-10 bg-card font-semibold shadow-[0_-1px_0_0_hsl(var(--border))]">
            <tr className="h-11 border-t-2 border-border tabular-nums">
              {columns.map((column) => (
                <td key={column.key} className={cn("px-2 py-1", column.key === "name" ? "ps-3 text-start" : "text-center", column.visibility)}>
                  <Cell column={column} rep={data.totals} period={period} />
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Phone list */}
      <ul className={cn("lg:hidden", tokens.surface, tokens.rowDivider)}>
        {reps.map((rep) => <li key={rep.id ?? rep.name}><RepMobileRow rep={rep} period={period} columns={data.columns} /></li>)}
      </ul>
    </>
  );
}

/** "אין פעילות בתקופה" + [חודש], shown above the zero rows (spec §4.8 States). */
export function NoActivityNote({ onMonth, showMonth }: { onMonth: () => void; showMonth: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className={tokens.meta}>אין פעילות בתקופה</span>
      {showMonth ? <Button type="button" variant="outline" className="h-10 lg:h-8" onClick={onMonth}>חודש</Button> : null}
    </div>
  );
}
