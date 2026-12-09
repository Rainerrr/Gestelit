"use client";

import { Fragment, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { count as formatCount } from "@/lib/sales/format";
import { InlineError, SkeletonRows } from "./states";
import { tokens } from "./tokens";

/**
 * DataTable (spec §3.3). ≥md: table with sticky header, 44px rows, tabular numbers. <md: list of mobileRow,
 * optionally grouped by day with sticky headers ("היום · 8"). Skeleton (8 rows), inline error, empty slot,
 * pager ("מציג 1–50 מתוך 142 ‹ 1 2 3 ›") or "טען עוד". Expandable rows toggle on row click and Enter.
 * Rows with rowHref navigate on click; the first column's content is a real <Link> (middle-click works); on phone
 * the whole row is a stretched <Link>.
 */

export type DataColumn<R> = {
  key: string;
  header: ReactNode;
  cell: (row: R) => ReactNode;
  /** CSS width, e.g. 96 or "12rem". Omit for a flexible column. */
  width?: number | string;
  align?: "start" | "end" | "center";
  sortable?: boolean;
  hideBelow?: "md" | "lg" | "xl";
};

export type SortState = { key: string; dir: "asc" | "desc" };

export type Paging = { mode: "pager" | "more"; page: number; pageSize: number; total: number; onPage: (page: number) => void };

export type DataTableProps<R> = {
  columns: DataColumn<R>[];
  rows: R[];
  rowKey: (row: R) => string;
  rowHref?: (row: R) => string | null | undefined;
  expandable?: (row: R) => ReactNode;
  mobileRow: (row: R) => ReactNode;
  groupBy?: (row: R) => string;
  /**
   * Full row count of a day group (e.g. from the API summary), for the header "יום שבת 28.11 · 12". Without it the
   * header counts the loaded rows, and leaves the count off a group that may continue on another page.
   */
  groupTotal?: (label: string, rows: R[]) => number | null | undefined;
  sort?: SortState | null;
  onSortChange?: (sort: SortState) => void;
  paging?: Paging;
  loading?: boolean;
  refreshing?: boolean;
  error?: string | null;
  onRetry?: () => void;
  empty: ReactNode;
  /** <td> cells of a total row, sticky at the bottom of the table (desktop). */
  stickyTotal?: ReactNode;
  /** Accessible name of the table. */
  caption?: string;
  className?: string;
};

const HIDE: Record<NonNullable<DataColumn<unknown>["hideBelow"]>, string> = {
  md: "hidden md:table-cell",
  lg: "hidden lg:table-cell",
  xl: "hidden xl:table-cell",
};
const ALIGN = { start: "text-start", end: "text-end", center: "text-center" } as const;

/** True when the event started on a control inside the row (the row element itself does not count). */
const isInteractive = (target: EventTarget | null, row: EventTarget | null) => {
  if (!(target instanceof Element)) return false;
  const control = target.closest("a,button,input,select,textarea,label,[role=button],[role=menuitem],[data-row-stop]");
  return Boolean(control && control !== row);
};

function pageNumbers(page: number, pages: number): (number | "…")[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const out: (number | "…")[] = [1];
  const start = Math.max(2, page - 1);
  const end = Math.min(pages - 1, page + 1);
  if (start > 2) out.push("…");
  for (let i = start; i <= end; i += 1) out.push(i);
  if (end < pages - 1) out.push("…");
  out.push(pages);
  return out;
}

export function DataTable<R>({
  columns, rows, rowKey, rowHref, expandable, mobileRow, groupBy, groupTotal, sort, onSortChange, paging,
  loading, refreshing, error, onRetry, empty, stickyTotal, caption, className,
}: DataTableProps<R>) {
  const router = useRouter();
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

  const toggle = (key: string) => setExpanded((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  });

  const handleRowClick = (event: MouseEvent, row: R, key: string) => {
    if (isInteractive(event.target, event.currentTarget)) return;
    if (expandable) {
      toggle(key);
      return;
    }
    const href = rowHref?.(row);
    if (!href) return;
    if (event.metaKey || event.ctrlKey) window.open(href, "_blank", "noopener");
    else router.push(href);
  };

  const handleRowKey = (event: KeyboardEvent, row: R, key: string) => {
    if (event.key !== "Enter" || isInteractive(event.target, event.currentTarget)) return;
    event.preventDefault();
    if (expandable) toggle(key);
    else {
      const href = rowHref?.(row);
      if (href) router.push(href);
    }
  };

  const showSkeleton = loading && rows.length === 0;
  const showEmpty = !loading && !error && rows.length === 0;
  const rowInteractive = Boolean(expandable || rowHref);

  /* ---------- Footer ---------- */
  let footer: ReactNode = null;
  if (paging && rows.length > 0) {
    const pages = Math.max(1, Math.ceil(paging.total / paging.pageSize));
    const first = paging.mode === "more" ? 1 : (paging.page - 1) * paging.pageSize + 1;
    const last = paging.mode === "more" ? rows.length : Math.min(paging.total, first + rows.length - 1);
    const summary = `מציג ${formatCount(first)}–${formatCount(last)} מתוך ${formatCount(paging.total)}`;
    footer = paging.mode === "more" ? (
      <div className="flex flex-col items-stretch gap-2 pt-3 md:flex-row md:items-center md:justify-between">
        <span className={tokens.meta}>{summary}</span>
        {rows.length < paging.total ? (
          <Button variant="outline" className="h-11 md:h-9" disabled={refreshing} onClick={() => paging.onPage(paging.page + 1)}>טען עוד</Button>
        ) : null}
      </div>
    ) : (
      <nav aria-label="דפים" className="flex flex-wrap items-center justify-between gap-2 pt-3">
        <span className={tokens.meta}>{summary}</span>
        {pages > 1 ? (
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="icon" className="h-11 w-11 md:h-9 md:w-9" aria-label="הדף הקודם" disabled={paging.page <= 1} onClick={() => paging.onPage(paging.page - 1)}>
              <ChevronRight />
            </Button>
            {pageNumbers(paging.page, pages).map((item, index) => item === "…" ? (
              <span key={`gap-${index}`} className="px-1 text-muted-foreground">…</span>
            ) : (
              <Button
                key={item}
                variant={item === paging.page ? "outline" : "ghost"}
                size="icon"
                aria-current={item === paging.page ? "page" : undefined}
                className={cn("h-11 w-11 tabular-nums md:h-9 md:w-9", item === paging.page && "border-primary text-primary")}
                onClick={() => paging.onPage(item)}
              >
                {item}
              </Button>
            ))}
            <Button variant="ghost" size="icon" className="h-11 w-11 md:h-9 md:w-9" aria-label="הדף הבא" disabled={paging.page >= pages} onClick={() => paging.onPage(paging.page + 1)}>
              <ChevronLeft />
            </Button>
          </div>
        ) : null}
      </nav>
    );
  }

  /* ---------- Phone list ---------- */
  const groups: { label: string; rows: R[] }[] = [];
  if (groupBy) {
    for (const row of rows) {
      const label = groupBy(row);
      const last = groups[groups.length - 1];
      if (last && last.label === label) last.rows.push(row);
      else groups.push({ label, rows: [row] });
    }
  }

  // A day split across pages: the last group while more rows remain, and (pager) the first group after page 1.
  const morePages = Boolean(paging && rows.length > 0 && (paging.mode === "more" ? rows.length < paging.total : paging.page * paging.pageSize < paging.total));
  const groupCount = (group: { label: string; rows: R[] }, index: number) => {
    const total = groupTotal?.(group.label, group.rows);
    if (total != null) return total;
    const partial = (morePages && index === groups.length - 1) || (paging?.mode === "pager" && paging.page > 1 && index === 0);
    return partial ? null : group.rows.length;
  };

  const renderMobileRow = (row: R) => {
    const key = rowKey(row);
    const isOpen = expanded.has(key);
    const href = rowHref?.(row);
    const content = mobileRow(row);
    return (
      <li key={key}>
        {expandable ? (
          <div
            role="button"
            tabIndex={0}
            aria-expanded={isOpen}
            onClick={(event) => handleRowClick(event, row, key)}
            onKeyDown={(event) => handleRowKey(event, row, key)}
            className={cn("block min-h-16 px-3 py-3 text-start", tokens.focusRing)}
          >
            {content}
            {isOpen ? <div className="mt-3 border-t pt-3">{expandable(row)}</div> : null}
          </div>
        ) : href ? (
          // H4: the whole row is a real link (long-press, open in new tab). The link is stretched under the content;
          // the content ignores pointer events except its own controls, which stay on top and keep their targets.
          <div className="relative min-h-16 px-3 py-3 has-[>a:active]:bg-accent/60">
            <Link href={href} tabIndex={-1} aria-hidden className="absolute inset-0" />
            <div className="pointer-events-none relative [&_a]:pointer-events-auto [&_button]:pointer-events-auto [&_input]:pointer-events-auto [&_[role=button]]:pointer-events-auto">{content}</div>
          </div>
        ) : (
          <div className="min-h-16 px-3 py-3">{content}</div>
        )}
      </li>
    );
  };

  const list = (
    <div className="md:hidden">
      {showSkeleton ? <div className={tokens.surface}><SkeletonRows count={8} variant="item" /></div> : null}
      {!showSkeleton && rows.length > 0 ? (
        groupBy ? (
          <div className="space-y-4">
            {groups.map((group, index) => (
              <section key={`${group.label}-${index}`} aria-label={group.label}>
                <h3 className="sticky top-[52px] z-10 -mx-4 bg-background px-4 py-2 text-[13px] font-semibold text-muted-foreground">
                  {(() => {
                    const n = groupCount(group, index);
                    return n == null ? group.label : `${group.label} · ${formatCount(n)}`;
                  })()}
                </h3>
                <ul className={cn(tokens.surface, tokens.rowDivider)}>{group.rows.map(renderMobileRow)}</ul>
              </section>
            ))}
          </div>
        ) : (
          <ul className={cn(tokens.surface, tokens.rowDivider)}>{rows.map(renderMobileRow)}</ul>
        )
      ) : null}
    </div>
  );

  /* ---------- Desktop table ---------- */
  const table = (
    <div className={cn("hidden md:block", tokens.surface)}>
      <table className="w-full table-fixed border-collapse text-sm" aria-busy={loading || refreshing || undefined}>
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        <thead className="sticky top-0 z-10 bg-card lg:top-14">
          <tr className="border-b border-border">
            {columns.map((column) => {
              const active = sort?.key === column.key;
              const ariaSort = active ? (sort?.dir === "asc" ? "ascending" : "descending") : undefined;
              return (
                <th
                  key={column.key}
                  scope="col"
                  aria-sort={ariaSort}
                  style={column.width !== undefined ? { width: typeof column.width === "number" ? `${column.width}px` : column.width } : undefined}
                  className={cn("h-10 px-3 text-[12px] font-medium text-muted-foreground", ALIGN[column.align ?? "start"], column.hideBelow && HIDE[column.hideBelow])}
                >
                  {column.sortable && onSortChange ? (
                    <button
                      type="button"
                      onClick={() => onSortChange({ key: column.key, dir: active && sort?.dir === "desc" ? "asc" : "desc" })}
                      className={cn("inline-flex items-center gap-1 rounded hover:text-foreground", active && "text-foreground", tokens.focusRing)}
                    >
                      {column.header}
                      {active ? (sort?.dir === "asc" ? <ArrowUp className="h-3 w-3" aria-hidden /> : <ArrowDown className="h-3 w-3" aria-hidden />) : null}
                    </button>
                  ) : column.header}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className={tokens.rowDivider}>
          {rows.map((row) => {
            const key = rowKey(row);
            const isOpen = expanded.has(key);
            const href = rowHref?.(row);
            return (
              <Fragment key={key}>
                <tr
                  tabIndex={rowInteractive ? 0 : undefined}
                  aria-expanded={expandable ? isOpen : undefined}
                  onClick={rowInteractive ? (event) => handleRowClick(event, row, key) : undefined}
                  onKeyDown={rowInteractive ? (event) => handleRowKey(event, row, key) : undefined}
                  className={cn("h-11 align-middle tabular-nums", rowInteractive && "cursor-pointer hover:bg-accent/50 focus-visible:bg-accent/50 focus-visible:outline-none", isOpen && "bg-accent/30")}
                >
                  {columns.map((column, index) => (
                    <td key={column.key} className={cn("truncate px-3 py-2", ALIGN[column.align ?? "start"], column.hideBelow && HIDE[column.hideBelow])}>
                      {index === 0 && href && !expandable ? (
                        <Link href={href} className="block truncate hover:underline" tabIndex={-1}>{column.cell(row)}</Link>
                      ) : column.cell(row)}
                    </td>
                  ))}
                </tr>
                {expandable && isOpen ? (
                  <tr className="bg-accent/20">
                    <td colSpan={columns.length} className="px-3 py-3">{expandable(row)}</td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
        {stickyTotal && rows.length > 0 ? (
          <tfoot className="sticky bottom-0 z-10 border-t-2 border-border bg-card font-semibold">
            <tr className="h-11 tabular-nums">{stickyTotal}</tr>
          </tfoot>
        ) : null}
      </table>
      {showSkeleton ? <SkeletonRows count={8} variant="table" /> : null}
    </div>
  );

  return (
    <div className={className}>
      {error ? <InlineError text={error} onRetry={onRetry} /> : null}
      {showEmpty ? <div className={tokens.surface}>{empty}</div> : (
        <>
          {table}
          {list}
        </>
      )}
      {footer}
    </div>
  );
}
