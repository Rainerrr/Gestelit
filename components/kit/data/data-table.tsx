"use client";

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { count as formatCount } from "@/lib/sales/format";
import type { XlsxCellValue, XlsxColumnType } from "@/lib/export/xlsx";
import { publishTableContext, type TableContext } from "@/components/ai/use-assistant-screen-context";
import { useAssistantDock } from "@/components/ai/assistant-dock";
import { InlineError, SkeletonRows } from "@/components/kit/data/states";
import { SelectionBar } from "@/components/kit/data/selection-bar";
import { tokens } from "@/components/kit/tokens";
import { useViewportTier } from "@/components/kit/use-breakpoint";

/**
 * DataTable, a.k.a. DataGrid (sales spec §3.3, admin spec §3.2). ≥md: table with a sticky header, tabular
 * numbers. <md: list of mobileRow (2 lines), optionally grouped by day with sticky headers ("היום · 8").
 * Skeleton (8 rows), inline error, empty slot, pager ("מציג 1–50 מתוך 142 ‹ 1 2 3 ›") or "טען עוד".
 * Expandable rows toggle on row click and Enter. Rows with rowHref navigate on click; the first column's content is
 * a real <Link> (middle-click works); on phone the whole row is a stretched <Link>.
 *
 * Admin additions (all optional, sales unchanged): `density` (compact 36px/13px · comfortable 44px/14px),
 * `numeric` columns (end-aligned header + cell, .num), `totals` (sticky TotalsRow on sunken + double rule summing
 * `sum` columns, "—" for the rest), `selection` (checkbox column + SelectionBar), `selectedKey` (row open in the
 * drawer: primary tint + 2px start bar), `scrollX` (horizontal scroll inside the surface, sticky first column),
 * and `screenContext` (publishes {kind, params, rowCount, selection} to the ✦ dock).
 *
 * Width rules (§3.2, §8.2): flexible columns (no `width`) keep a minimum (`minWidth`, default 160px), so they never
 * collapse to 0 when a drawer or the dock narrows the page. When the columns no longer fit, the table scrolls
 * sideways inside its surface with a sticky first column (never the page, never painting over the dock).
 * Action columns (`noExport`, or `truncate: false`) are not truncated, so nothing renders beside ⋯.
 *
 * Sorting: with `sort`/`onSortChange` the page controls it. Otherwise a compact (admin) table without paging sorts
 * itself on header click and keeps the state in the URL (`?sort=due`, `?sort=-amount` for descending).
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
  /** Numbers: end-aligned header and cell, tabular figures (spec §1.2). Implies align="end". */
  numeric?: boolean;
  /** Raw numeric value: used by totals (`sum`) and by ExportButton. */
  value?: (row: R) => number | null | undefined;
  /** Sum this column in the totals row (one unit / currency only, R7). */
  sum?: boolean;
  /** Formats the totals cell (defaults to he-IL grouping). */
  formatTotal?: (total: number) => ReactNode;
  /** Plain header text for Excel when `header` is not a string. */
  exportLabel?: string;
  /** Excel type (lib/export/xlsx.ts). */
  exportType?: XlsxColumnType;
  /** Excel value; defaults to `value(row)` for numeric columns, else the cell when it is a string/number. */
  exportValue?: (row: R) => XlsxCellValue;
  /** Leave the column out of Excel (actions, ⋯). Such columns are not truncated (action cells). */
  noExport?: boolean;
  /** false = never truncate the cell (actions, short status words). Default: truncate. */
  truncate?: boolean;
  /** Minimum width of a flexible column (no `width`) in px. Default 160. */
  minWidth?: number;
  /** Sort key for the URL-backed sort (defaults to `value`, then `exportValue`). */
  sortValue?: (row: R) => string | number | null | undefined;
};

export type DataTableSelection = {
  selected: ReadonlySet<string>;
  onChange: (next: Set<string>) => void;
  /** Bulk actions shown in the SelectionBar (after "⤓ ייצוא של הנבחרים" and "✦ שאלו על n שנבחרו"). */
  actions?: ReactNode;
  /** Export of the selected rows (wire to ExportButton logic). */
  onExport?: () => void;
  /** Ask about the selection (opens the dock). */
  onAsk?: () => void;
  /** Labels for the AI screen context. */
  label?: (key: string) => { type: "job" | "customer" | "supplier" | "invoice" | "worker" | "session"; label: string } | null;
};

export type SortState = { key: string; dir: "asc" | "desc" };

export type Paging = { mode: "pager" | "more"; page: number; pageSize: number; total: number; onPage: (page: number) => void };

export type DataTableProps<R> = {
  columns: DataColumn<R>[];
  rows: R[];
  rowKey: (row: R) => string;
  rowHref?: (row: R) => string | null | undefined;
  expandable?: (row: R) => ReactNode;
  /** Phone row (2 lines: identity + primary figure; 2–3 muted facts). Defaults to the first two columns. */
  mobileRow?: (row: R) => ReactNode;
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
  /** compact = 36px rows, 13px (admin default); comfortable = 44px, 14px (sales default, rows with buttons). */
  density?: "compact" | "comfortable";
  /** Totals row from `sum` columns: true, or { label } (default "סה״כ ({n} שורות)"). Mandatory on money/hours tables. */
  totals?: boolean | { label?: ReactNode };
  selection?: DataTableSelection;
  /** The row that is open in the drawer. */
  selectedKey?: string | null;
  /** Horizontal scroll inside the surface with a sticky first column (the header is then sticky within the surface). */
  scrollX?: boolean;
  /** Publishes the table to the ✦ dock screen context (spec §4.3). */
  screenContext?: Omit<TableContext, "rowCount"> & { rowCount?: number };
};

const HIDE: Record<NonNullable<DataColumn<unknown>["hideBelow"]>, string> = {
  md: "hidden md:table-cell",
  lg: "hidden lg:table-cell",
  xl: "hidden xl:table-cell",
};
const ALIGN = { start: "text-start", end: "text-end", center: "text-center" } as const;
const alignOf = <R,>(column: DataColumn<R>) => ALIGN[column.align ?? (column.numeric ? "end" : "start")];

const totalFormat = new Intl.NumberFormat("he-IL", { maximumFractionDigits: 2 });

const FLEX_MIN = 160;
/** A column width in px for the minimum-width budget ("12rem" → 192; % and auto count as 0). */
const widthPx = (width: number | string | undefined) => {
  if (typeof width === "number") return width;
  if (!width) return 0;
  const match = /^([\d.]+)(px|rem)?$/.exec(width.trim());
  if (!match) return 0;
  return Number(match[1]) * (match[2] === "rem" ? 16 : 1);
};

/* ---------- URL-backed sort (?sort=key | ?sort=-key) ---------- */
const SORT_EVENT = "gestelit:table-sort";
const subscribeSearch = (listener: () => void) => {
  window.addEventListener("popstate", listener);
  window.addEventListener(SORT_EVENT, listener);
  return () => {
    window.removeEventListener("popstate", listener);
    window.removeEventListener(SORT_EVENT, listener);
  };
};
const readSortParam = () => new URLSearchParams(window.location.search).get("sort") ?? "";
const parseSort = (value: string): SortState | null => {
  if (!value) return null;
  return value.startsWith("-") ? { key: value.slice(1), dir: "desc" } : { key: value, dir: "asc" };
};
const collator = new Intl.Collator("he", { numeric: true, sensitivity: "base" });
const compareValues = (a: unknown, b: unknown) => {
  const emptyA = a === null || a === undefined || a === "";
  const emptyB = b === null || b === undefined || b === "";
  if (emptyA || emptyB) return emptyA === emptyB ? 0 : emptyA ? 1 : -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime();
  return collator.compare(String(a), String(b));
};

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

/**
 * A numeric cell's content in its own bidi isolate (direction from its first strong character, LTR when it has
 * none), so a plain money string reads "25,488 ₪" and never flips to "₪ 25,488" in an RTL row; a Hebrew value
 * ("באיחור 5 ימ׳") still reads right to left.
 */
function NumericContent({ children }: { children: ReactNode }) {
  if (children === null || children === undefined || children === false) return null;
  return <bdi>{children}</bdi>;
}

export function DataTable<R>({
  columns, rows: sourceRows, rowKey, rowHref, expandable, mobileRow, groupBy, groupTotal, sort, onSortChange, paging,
  loading, refreshing, error, onRetry, empty, stickyTotal, caption, className,
  density = "comfortable", totals, selection, selectedKey, scrollX, screenContext,
}: DataTableProps<R>) {
  const router = useRouter();
  const pathname = usePathname();
  const dock = useAssistantDock();
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

  /* ---------- Sort: controlled, or URL-backed for compact tables without paging ---------- */
  const urlSort = sort === undefined && !onSortChange && !paging && density === "compact";
  const sortParam = useSyncExternalStore(subscribeSearch, readSortParam, () => "");
  const urlSortState = urlSort ? parseSort(sortParam) : null;
  const accessorFor = (column: DataColumn<R>) => column.sortValue
    ?? column.value
    ?? (column.exportValue as ((row: R) => unknown) | undefined)
    ?? null;
  const canUrlSort = (column: DataColumn<R>) => urlSort && column.sortable !== false && !column.noExport && Boolean(accessorFor(column));
  const handleUrlSort = useCallback((next: SortState) => {
    const params = new URLSearchParams(window.location.search);
    params.set("sort", next.dir === "desc" ? `-${next.key}` : next.key);
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    queueMicrotask(() => window.dispatchEvent(new Event(SORT_EVENT)));
  }, [pathname, router]);
  const activeSort = urlSort ? urlSortState : sort;
  const sortHandler = urlSort ? handleUrlSort : onSortChange;
  const sortColumn = urlSort && urlSortState ? columns.find((column) => column.key === urlSortState.key && canUrlSort(column)) : undefined;
  // Plain computation (≤500 rows; no paging here): sorted copy, empty values last in both directions.
  let sortedRows = sourceRows;
  if (sortColumn && urlSortState) {
    const accessor = accessorFor(sortColumn)!;
    const factor = urlSortState.dir === "desc" ? -1 : 1;
    const empty = (v: unknown) => v === null || v === undefined || v === "";
    sortedRows = sourceRows
      .map((row, index) => ({ row, index, value: accessor(row) }))
      .sort((a, b) => {
        if (empty(a.value) !== empty(b.value)) return empty(a.value) ? 1 : -1;
        return compareValues(a.value, b.value) * factor || a.index - b.index;
      })
      .map((entry) => entry.row);
  }
  const rows = sortedRows;

  /* ---------- Width budget and overflow (scroll inside the surface, never the page) ---------- */
  const minWidths = useMemo(() => {
    const select = selection ? 40 : 0;
    const sumFor = (visible: (column: DataColumn<R>) => boolean) => select + columns.filter(visible).reduce(
      (sum, column) => sum + (column.width !== undefined ? widthPx(column.width) : column.minWidth ?? FLEX_MIN), 0);
    return {
      md: sumFor((column) => !column.hideBelow || column.hideBelow === "md"),
      lg: sumFor((column) => column.hideBelow !== "xl"),
      xl: sumFor(() => true),
    };
  }, [columns, selection]);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const [overflowing, setOverflowing] = useState(false);
  const [surfaceWidth, setSurfaceWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    const tableElement = tableRef.current;
    if (!surface || !tableElement || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      setSurfaceWidth(surface.clientWidth || null);
      setOverflowing(tableElement.offsetWidth > surface.clientWidth + 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(surface);
    observer.observe(tableElement);
    return () => observer.disconnect();
  }, [rows.length > 0, Boolean(error)]); // eslint-disable-line react-hooks/exhaustive-deps
  /* ---------- Column hiding follows the table's own width, not only the viewport ----------
   * `hideBelow` drops low-value columns at the viewport tier (CSS, before hydration). Once the surface is measured,
   * the tier is the smaller of the viewport's and the one whose column budget fits the surface, so a drawer that
   * pushes the board or the ✦ dock drops the same columns a narrower window would, instead of clipping values. */
  const viewportTier = useViewportTier();
  const RANK = { md: 1, lg: 2, xl: 3 } as const;
  const containerTier: keyof typeof RANK | null = surfaceWidth === null
    ? null
    : minWidths.xl <= surfaceWidth + 1 ? "xl" : minWidths.lg <= surfaceWidth + 1 ? "lg" : "md";
  const tier: keyof typeof RANK | null = viewportTier === null || containerTier === null
    ? null
    : RANK[containerTier] < RANK[viewportTier] ? containerTier : viewportTier;
  const isHidden = (column: DataColumn<R>) => Boolean(tier && column.hideBelow && RANK[column.hideBelow] > RANK[tier]);
  const hideClass = (column: DataColumn<R>) => {
    if (!column.hideBelow) return undefined;
    if (!tier) return HIDE[column.hideBelow];
    return isHidden(column) ? "hidden" : undefined;
  };
  const scrolls = Boolean(scrollX || overflowing);
  const compact = density === "compact";
  const rowHeight = compact ? "h-9 text-[13px]" : "h-11";
  const cellPad = compact ? "px-3 py-1.5" : "px-3 py-2";

  /* ---------- AI screen context (spec §4.3) ---------- */
  const contextKey = screenContext ? JSON.stringify(screenContext) : "";
  const selectionKeys = selection ? Array.from(selection.selected).join("|") : "";
  useEffect(() => {
    if (!screenContext) return;
    const picked = selection ? Array.from(selection.selected).slice(0, 50) : [];
    return publishTableContext({
      ...screenContext,
      rowCount: screenContext.rowCount ?? paging?.total ?? rows.length,
      selection: picked.flatMap((key) => {
        const label = selection?.label?.(key);
        return label ? [{ ...label, id: key }] : [];
      }),
    });
  }, [contextKey, rows.length, paging?.total, selectionKeys]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- Totals ---------- */
  const totalsRow = useMemo(() => {
    if (!totals || rows.length === 0) return null;
    const label = typeof totals === "object" && totals.label ? totals.label : `סה״כ (${formatCount(rows.length)} שורות)`;
    return columns.map((column, index) => {
      if (index === 0) return label;
      if (!column.sum || !column.value) return null;
      let sum = 0;
      let seen = false;
      for (const row of rows) {
        const value = column.value(row);
        if (typeof value === "number" && Number.isFinite(value)) {
          sum += value;
          seen = true;
        }
      }
      if (!seen) return "—";
      return column.formatTotal ? column.formatTotal(sum) : totalFormat.format(sum);
    });
  }, [totals, rows, columns]);

  /* ---------- Selection ---------- */
  const allKeys = selection ? rows.map(rowKey) : [];
  const allSelected = Boolean(selection && allKeys.length > 0 && allKeys.every((key) => selection.selected.has(key)));
  const toggleRow = (key: string) => {
    if (!selection) return;
    const next = new Set(selection.selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    selection.onChange(next);
  };
  const toggleAll = () => {
    if (!selection) return;
    selection.onChange(allSelected ? new Set() : new Set(allKeys));
  };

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
    const content = mobileRow ? mobileRow(row) : (
      <div className="min-w-0">
        <div className="flex items-baseline justify-between gap-3 text-[15px]">
          <span className="min-w-0 truncate">{columns[0]?.cell(row)}</span>
          {columns.find((column) => column.numeric) ? <span className="shrink-0 num"><NumericContent>{columns.find((column) => column.numeric)?.cell(row)}</NumericContent></span> : null}
        </div>
        <div className="mt-0.5 truncate text-[13px] text-muted-foreground">{columns.slice(1, 4).filter((column) => !column.numeric).map((column) => column.cell(row)).filter(Boolean).map((node, index) => <span key={index}>{index ? " · " : ""}{node}</span>)}</div>
      </div>
    );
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
  const stickyFirst = scrolls ? "sticky start-0 z-[1] bg-inherit" : "";
  // The totals label spans the leading text columns that have no total, so "סה״כ (23 שורות)" is never cut. Not when
  // the table scrolls sideways: the label cell is sticky there, and a sticky span would cover the totals beside it,
  // so it stays one column wide (the empty cells keep every total under its header at any scroll).
  // The label sits in the first visible column: when the identity column is hidden (a code column below xl), the
  // label moves to the next one instead of disappearing and shifting every total one column toward the start.
  // The span counts visible columns only (a hidden cell takes no grid slot).
  const labelAt = tier ? Math.max(0, columns.findIndex((column) => !isHidden(column))) : 0;
  const labelFits = labelAt === 0 || Boolean(totalsRow && totalsRow[labelAt] === null && !columns[labelAt].numeric);
  const spanned = new Set<number>();
  let totalsSpan = 1;
  if (totalsRow && !scrolls && labelFits) {
    for (let index = labelAt + 1; index < columns.length; index += 1) {
      const column = columns[index];
      if (tier && isHidden(column)) continue;
      if (totalsRow[index] !== null || column.numeric || (!tier && column.hideBelow)) break;
      spanned.add(index);
      totalsSpan += 1;
    }
  }
  const truncates = (column: DataColumn<R>) => column.truncate ?? !column.noExport;
  const table = (
    <div
      ref={surfaceRef}
      className={cn("hidden md:block", tokens.surface, scrolls ? "overflow-x-auto overscroll-x-contain" : "overflow-x-clip")}
      style={{ "--dt-min-md": `${minWidths.md}px`, "--dt-min-lg": `${minWidths.lg}px`, "--dt-min-xl": `${minWidths.xl}px` } as CSSProperties}
    >
      <table
        ref={tableRef}
        className={cn("w-full border-collapse text-sm", scrollX ? "min-w-max" : tier ? "table-fixed" : "table-fixed min-w-[var(--dt-min-md)] lg:min-w-[var(--dt-min-lg)] xl:min-w-[var(--dt-min-xl)]")}
        style={!scrollX && tier ? { minWidth: minWidths[tier] } : undefined}
        aria-busy={loading || refreshing || undefined}
      >
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        <thead className={cn("z-10", compact ? "bg-sunken" : "bg-card", !scrolls && "sticky top-0 lg:top-14")}>
          <tr className={cn("border-b", compact ? "border-rule-strong" : "border-border")}>
            {selection ? (
              <th scope="col" className="w-10 px-3">
                <input type="checkbox" aria-label="בחירת כל השורות" checked={allSelected} onChange={toggleAll} className="h-4 w-4 accent-[hsl(var(--primary))]" />
              </th>
            ) : null}
            {columns.map((column, columnIndex) => {
              const active = activeSort?.key === column.key;
              const ariaSort = active ? (activeSort?.dir === "asc" ? "ascending" : "descending") : undefined;
              const sortable = urlSort ? canUrlSort(column) : Boolean(column.sortable && onSortChange);
              return (
                <th
                  key={column.key}
                  scope="col"
                  aria-sort={ariaSort}
                  style={column.width !== undefined ? { width: typeof column.width === "number" ? `${column.width}px` : column.width } : undefined}
                  className={cn("overflow-hidden whitespace-nowrap", compact ? "h-9 px-3 text-[12px] font-semibold text-muted-foreground" : "h-10 px-3 text-[12px] font-medium text-muted-foreground", alignOf(column), hideClass(column), columnIndex === 0 && stickyFirst, columnIndex === 0 && scrolls && (compact ? "bg-sunken" : "bg-card"))}
                >
                  {sortable && sortHandler ? (
                    <button
                      type="button"
                      onClick={() => sortHandler({ key: column.key, dir: active ? (activeSort?.dir === "desc" ? "asc" : "desc") : column.numeric ? "desc" : "asc" })}
                      className={cn("inline-flex max-w-full items-center gap-1 rounded hover:text-foreground", column.numeric && "flex-row-reverse", active && "text-foreground", tokens.focusRing)}
                    >
                      <span className="truncate"><bdi>{column.header}</bdi></span>
                      {active ? (activeSort?.dir === "asc" ? <ArrowUp className="h-3 w-3 shrink-0" aria-hidden /> : <ArrowDown className="h-3 w-3 shrink-0" aria-hidden />) : null}
                    </button>
                  ) : <bdi>{column.header}</bdi>}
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
            const isSelected = selectedKey === key || Boolean(selection?.selected.has(key));
            return (
              <Fragment key={key}>
                <tr
                  tabIndex={rowInteractive ? 0 : undefined}
                  aria-expanded={expandable ? isOpen : undefined}
                  aria-selected={selectedKey !== undefined || selection ? isSelected : undefined}
                  onClick={rowInteractive ? (event) => handleRowClick(event, row, key) : undefined}
                  onKeyDown={rowInteractive ? (event) => handleRowKey(event, row, key) : undefined}
                  className={cn(
                    rowHeight, "relative align-middle tabular-nums",
                    scrolls ? (isSelected ? "bg-primary-tint" : "bg-card") : isSelected && "bg-primary-tint",
                    rowInteractive && "cursor-pointer hover:bg-sunken focus-visible:bg-sunken focus-visible:outline-none",
                    isOpen && "bg-sunken",
                    selectedKey === key && "shadow-[inset_-2px_0_0_hsl(var(--primary))]",
                  )}
                >
                  {selection ? (
                    <td className="w-10 px-3" data-row-stop>
                      <input type="checkbox" aria-label="בחירת שורה" checked={selection.selected.has(key)} onChange={() => toggleRow(key)} className="h-4 w-4 accent-[hsl(var(--primary))]" />
                    </td>
                  ) : null}
                  {columns.map((column, index) => (
                    <td key={column.key} className={cn(truncates(column) ? cn("truncate", cellPad) : cn("overflow-visible whitespace-nowrap", compact ? "px-2 py-1.5" : "px-2 py-2"), alignOf(column), column.numeric && "num", hideClass(column), index === 0 && stickyFirst)}>
                      {index === 0 && href && !expandable ? (
                        <Link href={href} className="block truncate hover:underline" tabIndex={-1}>{column.cell(row)}</Link>
                      ) : column.numeric ? <NumericContent>{column.cell(row)}</NumericContent> : column.cell(row)}
                    </td>
                  ))}
                </tr>
                {expandable && isOpen ? (
                  <tr className="bg-sunken/60">
                    <td colSpan={columns.length + (selection ? 1 : 0)} className="px-3 py-3">{expandable(row)}</td>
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
        ) : totalsRow ? (
          <tfoot className={cn("rule-double z-10 bg-sunken font-semibold", !scrolls && "sticky bottom-0")}>
            <tr className={cn(rowHeight, "num")}>
              {selection ? <td className="w-10" /> : null}
              {totalsRow.map((value, index) => {
                if (spanned.has(index)) return null;
                const isLabel = labelFits && index === labelAt;
                const content = index === 0 ? (labelFits && labelAt === 0 ? value : null) : isLabel ? totalsRow[0] : value;
                return (
                  <td
                    key={columns[index].key}
                    colSpan={isLabel && totalsSpan > 1 ? totalsSpan : undefined}
                    // A total is exact money: never cut it with an ellipsis ("…9,764 ₪" for 119,764 ₪). Numeric totals keep a
                    // tighter padding and may use the cell's padding gutter instead of truncating (600 weight is wider
                    // than the 400-weight body values the column was sized for).
                    className={cn(isLabel ? cn("whitespace-nowrap", cellPad) : columns[index].numeric ? (compact ? "overflow-visible whitespace-nowrap px-1.5 py-1.5" : "overflow-visible whitespace-nowrap px-1.5 py-2") : cn("truncate", cellPad), alignOf(columns[index]), hideClass(columns[index]), index === 0 && stickyFirst, index === 0 && scrolls && "bg-sunken")}
                  >
                    {columns[index].numeric && !isLabel ? <NumericContent>{content}</NumericContent> : content}
                  </td>
                );
              })}
            </tr>
          </tfoot>
        ) : null}
      </table>
      {showSkeleton ? <SkeletonRows count={8} variant={compact ? "row" : "table"} /> : null}
    </div>
  );

  const selectedCount = selection?.selected.size ?? 0;
  // §3.2: "✦ שאלו על 3 שנבחרו" on every table that publishes its screen context, even when the page wires no handler:
  // the dock reads the selection from that context.
  const defaultAsk = selection && !selection.onAsk && screenContext && dock.available
    ? () => dock.ask({ prompt: `על ${selectedCount} השורות שבחרתי בטבלה: מה המצב שלהן ומה דורש טיפול?`, label: `שאלו על ${selectedCount} שנבחרו` })
    : undefined;

  return (
    <div className={className}>
      {selection && selectedCount > 0 ? (
        <SelectionBar count={selectedCount} onClear={() => selection.onChange(new Set())} onExport={selection.onExport} onAsk={selection.onAsk ?? defaultAsk} actions={selection.actions} className="mb-2" />
      ) : null}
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
