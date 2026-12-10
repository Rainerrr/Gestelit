"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { Table2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { tokens } from "@/components/kit/tokens";
import { DASH } from "@/lib/format/display";

/**
 * ChartCard: the frame of one dashboard widget. Title (15/600) + one line that says what the chart means (12px,
 * receding) + at most three quiet actions at the end: a segmented switch (`headerAddon`), "טבלה" (the same numbers
 * as an accessible table, on demand), ⤓ (`exportSlot`) and the drill-down link. The body handles its own states:
 * a skeleton shaped like the chart while loading, one inline error with retry, one empty sentence.
 */

export type ChartTableColumn<R> = {
  key: string;
  label: string;
  numeric?: boolean;
  value: (row: R) => ReactNode;
};
export type ChartTableSpec<R> = { caption: string; columns: ChartTableColumn<R>[]; rows: R[] };

export type SkeletonShape = "columns" | "bars" | "aging" | "list" | "line";

export type ChartCardProps<R> = {
  title: string;
  meaning?: ReactNode;
  href?: string;
  linkLabel?: string;
  exportSlot?: ReactNode;
  headerAddon?: ReactNode;
  table?: ChartTableSpec<R> | null;
  loading?: boolean;
  error?: boolean;
  onRetry?: () => void;
  empty?: boolean;
  emptyText?: ReactNode;
  skeleton?: SkeletonShape;
  /** Body height, so loading, empty and loaded states keep the layout still. */
  bodyHeight?: number;
  id?: string;
  className?: string;
  children?: ReactNode;
};

export function ChartCard<R>({
  title, meaning, href, linkLabel = "לפירוט", exportSlot, headerAddon, table, loading, error, onRetry, empty, emptyText, skeleton = "columns", bodyHeight, id, className, children,
}: ChartCardProps<R>) {
  const [showTable, setShowTable] = useState(false);
  const titleId = id ? `${id}-title` : undefined;
  const canTable = Boolean(table && table.rows.length && !loading && !error && !empty);

  let body: ReactNode;
  if (loading) body = <ChartSkeleton shape={skeleton} height={bodyHeight} />;
  else if (error)
    body = (
      <div role="alert" className="flex h-full min-h-24 flex-col items-start justify-center gap-1 text-[13px]" style={{ minHeight: bodyHeight }}>
        <span>לא הצלחנו לטעון את הנתונים.</span>
        {onRetry ? (
          <button type="button" onClick={onRetry} className={cn("text-primary hover:underline", tokens.focusRing)}>נסה שוב</button>
        ) : null}
      </div>
    );
  else if (empty)
    body = (
      <div className="flex h-full min-h-24 items-center text-[13px] leading-5 text-ink-3" style={{ minHeight: bodyHeight }}>
        <p>{emptyText ?? "אין נתונים בתקופה הזו."}</p>
      </div>
    );
  else if (showTable && table) body = <ChartTable spec={table} maxHeight={bodyHeight} />;
  else body = children;

  return (
    <section id={id} aria-labelledby={titleId} className={cn("flex min-w-0 flex-col rounded-lg border bg-card px-5 pb-4 pt-4 scroll-mt-20", className)}>
      <header className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={titleId} className="text-[15px] font-semibold leading-[22px]">{title}</h2>
          {meaning ? <p className="mt-0.5 text-[12px] leading-[18px] text-ink-3">{meaning}</p> : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {headerAddon}
          {canTable ? (
            <button
              type="button"
              aria-pressed={showTable}
              onClick={() => setShowTable((value) => !value)}
              title={showTable ? "חזרה לתרשים" : "הצגה כטבלה"}
              aria-label="הצגה כטבלה"
              className={cn("inline-flex h-8 w-8 items-center justify-center rounded-md text-ink-2 hover:bg-sunken hover:text-foreground", showTable && "bg-sunken text-foreground", tokens.focusRing)}
            >
              <Table2 className="h-4 w-4" aria-hidden />
            </button>
          ) : null}
          {exportSlot && !loading && !error && !empty ? <span className="[&_button]:h-8 [&_button]:w-8 [&_button]:px-0 [&_button]:text-[15px] [&_button]:text-ink-2">{exportSlot}</span> : null}
          {href ? (
            <Link href={href} className={cn("inline-flex h-8 items-center rounded-md px-2 text-[12px] text-primary hover:bg-sunken", tokens.focusRing)}>
              {linkLabel} ›
            </Link>
          ) : null}
        </div>
      </header>
      <div className="mt-4 min-h-0 flex-1" aria-busy={loading || undefined}>{body}</div>
    </section>
  );
}

/** The chart's numbers as a real table (screen readers, exact values, "show me the data"). */
export function ChartTable<R>({ spec, maxHeight }: { spec: ChartTableSpec<R>; maxHeight?: number }) {
  return (
    <div className="overflow-auto" style={{ maxHeight }}>
      <table className="w-full text-[13px]">
        <caption className="sr-only">{spec.caption}</caption>
        <thead className="sticky top-0 bg-card">
          <tr className="border-b border-rule-strong">
            {spec.columns.map((column) => (
              <th key={column.key} scope="col" className={cn("h-8 px-2 text-start text-[12px] font-semibold text-ink-2", column.numeric && "text-end")}>{column.label}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {spec.rows.map((row, index) => (
            <tr key={index}>
              {spec.columns.map((column) => {
                const cell = column.value(row);
                return (
                  <td key={column.key} className={cn("h-8 px-2", column.numeric && "num text-end")}>
                    {cell === null || cell === undefined || cell === "" ? DASH : cell}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Skeletons shaped like the chart they stand for. */
export function ChartSkeleton({ shape, height = 220 }: { shape: SkeletonShape; height?: number }) {
  const bar = "animate-pulse rounded-sm bg-muted";
  if (shape === "bars" || shape === "list")
    return (
      <div aria-hidden className="space-y-3.5" style={{ minHeight: height }}>
        {[86, 72, 61, 48, 40, 31, 22].map((w, i) => (
          <div key={i} className="flex items-center gap-3">
            <span className={cn(bar, "h-3 w-24 shrink-0")} />
            <span className={cn(bar, "h-2.5")} style={{ width: `${w}%` }} />
          </div>
        ))}
      </div>
    );
  if (shape === "aging")
    return (
      <div aria-hidden className="flex items-end gap-4" style={{ height }}>
        {[70, 38, 26, 14, 9].map((h, i) => (
          <span key={i} className={cn(bar, "flex-1")} style={{ height: `${h}%` }} />
        ))}
      </div>
    );
  if (shape === "line") return <div aria-hidden className={cn(bar, "w-full")} style={{ height }} />;
  return (
    <div aria-hidden className="flex items-end gap-2" style={{ height }}>
      {[46, 52, 60, 55, 48, 58, 66, 62, 70, 64, 72, 40].map((h, i) => (
        <span key={i} className={cn(bar, "flex-1")} style={{ height: `${h}%` }} />
      ))}
    </div>
  );
}

/** A legend entry: a small swatch beside text in the text ink (never coloured text). */
export function LegendItem({ color, label, hollow }: { color: string; label: ReactNode; hollow?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[12px] text-ink-2">
      <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-[3px]" style={hollow ? { boxShadow: `inset 0 0 0 1.5px ${color}` } : { background: color }} />
      {label}
    </span>
  );
}
