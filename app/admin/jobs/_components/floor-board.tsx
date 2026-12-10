"use client";

import { useCallback, useEffect, useMemo, useState, type KeyboardEvent, type MouseEvent } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import { ActiveFilterChips, type ActiveChip } from "@/components/kit/page/active-filter-chips";
import {
  PeriodChips,
  PORTAL_PERIODS,
  PORTAL_PERIOD_PRESETS,
  isPortalPeriod,
  portalPeriodRange,
  type PortalPeriod,
} from "@/components/kit/page/period-chips";
import { FigureStrip, type FigureItem } from "@/components/kit/data/figure-strip";
import { DataTable, type DataColumn, type SortState } from "@/components/kit/data/data-table";
import { ExportButton } from "@/components/kit/data/export-button";
import { RouteTrack } from "@/components/kit/data/route-track";
import { Dash, DueCell, Duration, IdCell, Num } from "@/components/kit/data/cells";
import { StatusMark } from "@/components/kit/data/status-mark";
import { EmptyLine, RefreshingHint } from "@/components/kit/data/states";
import { AskChip } from "@/components/ai/ask-chip";
import { kit, tokens } from "@/components/kit/tokens";
import { usePortal } from "@/contexts/PortalContext";
import { useAdminGuard } from "@/hooks/useAdminGuard";
import { cn } from "@/lib/utils";
import { date, dateTime, due, hm, int, relative, time } from "@/lib/format/display";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
import type { XlsxSheet } from "@/lib/export/xlsx";
import { JobCreationWizard } from "../../manage/_components/job-creation-wizard";
import {
  FIGURE_KEYS,
  FIGURE_LABELS,
  FIGURE_TITLES,
  filterFloorRows,
  findFloorRow,
  floorCounts,
  isFloorFigure,
  matchesFigure,
  routeDisplay,
  sortFloorRows,
  stuckCount,
  type FloorFigure,
  type FloorRow,
  type FloorSort,
  type FloorSortKey,
} from "./floor-data";
import { useFloorData } from "./use-floor-data";
import { JobDrawer } from "./job-drawer";

/**
 * עבודות: the floor board (admin spec §5.4, §6.2). Merges the old active list, the archive tab and /admin/history.
 * PageHeader (56) → FigureStrip (56, every figure a filter) → toolbar (36) → compact DataTable sorted by urgency.
 * Every filter is in the URL (R13): ?status=done · ?f=late|today|week|noShift|missingSetup · ?q= · ?customer= ·
 * ?station= · ?period= (done) · ?sort=due.asc · ?job= (the drawer; a number or an id) · ?tests=1.
 */

const SORT_KEYS: FloorSortKey[] = ["urgency", "number", "customer", "due", "good", "lastReport", "closedAt", "gross", "net"];

const israelDay = (at: Date) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(at);

const parseSort = (value: string | null): FloorSort => {
  if (!value) return { key: "urgency", dir: "asc" };
  const [key, dir] = value.split(".");
  return SORT_KEYS.includes(key as FloorSortKey) ? { key: key as FloorSortKey, dir: dir === "desc" ? "desc" : "asc" } : { key: "urgency", dir: "asc" };
};

const goodText = (row: FloorRow) => (row.planned ? `${int(row.good)} / ${int(row.planned)}` : null);

/** Route cell: the RouteTrack, or the one exception word that explains why there is no route. */
function RouteCell({ row }: { row: FloorRow }) {
  if (row.scheduledFor) return <StatusMark tone="muted" text={`מתוזמן ל-${date(row.scheduledFor)}`} />;
  if (row.missingSetup) return <StatusMark tone="due" text="חסרה הגדרה" title="לא הוגדרו מוצר ומסלול תחנות" />;
  if (row.routeState === "failed") return <Dash reason="לא נטען: שגיאת נתונים" />;
  if (!row.route.length) return <Dash />;
  return <RouteTrack steps={row.route} />;
}

function openColumns(): DataColumn<FloorRow>[] {
  return [
    { key: "number", header: "פק״ע", width: 72, sortable: true, cell: (row) => <span data-job={row.number}><IdCell value={row.number} /></span> },
    { key: "customer", header: "לקוח", width: 140, sortable: true, cell: (row) => <span title={row.customer ?? undefined}>{row.customer ?? <Dash />}</span> },
    // Widths sum to ≤ the 1093 surface (~835px) with "דיווח אחרון" hidden below xl: no sideways scroll (§5.4).
    { key: "product", header: "מוצר", minWidth: 140, cell: (row) => <span title={row.product ?? undefined} className="text-muted-foreground">{row.product ?? "—"}</span> },
    { key: "due", header: "אספקה", width: 104, sortable: true, cell: (row) => <DueCell value={row.due?.slice(0, 10)} /> },
    { key: "route", header: "תחנה נוכחית", width: 160, cell: (row) => <RouteCell row={row} /> },
    {
      key: "good",
      header: "תקינות / יעד",
      width: 124,
      numeric: true,
      sortable: true,
      cell: (row) => (goodText(row) ? <bdi dir="ltr" className="num">{goodText(row)}</bdi> : <Dash reason="לא הוגדר יעד" />),
    },
    {
      key: "lastReport",
      header: "דיווח אחרון",
      width: 112,
      sortable: true,
      hideBelow: "xl",
      cell: (row) => (row.lastReportAt ? <span className="num" title={dateTime(row.lastReportAt)}>{relative(row.lastReportAt)}</span> : row.routeState === "failed" ? <Dash reason="לא נטען: שגיאת נתונים" /> : <span className="text-ink-3">—</span>),
    },
    {
      key: "malfunctions",
      header: "תקלות",
      width: 72,
      numeric: true,
      cell: (row) => (row.openMalfunctions === null ? <Dash reason="לא נטען: שגיאת נתונים" /> : row.openMalfunctions > 0 ? <span className="num font-medium text-late">{int(row.openMalfunctions)}</span> : null),
    },
  ];
}

function doneColumns(): DataColumn<FloorRow>[] {
  const hours = (minutes: number) => <bdi dir="ltr" className="num">{hm(minutes)}</bdi>;
  return [
    { key: "number", header: "פק״ע", width: 72, sortable: true, cell: (row) => <span data-job={row.number}><IdCell value={row.number} /></span> },
    { key: "customer", header: "לקוח", width: 150, sortable: true, cell: (row) => row.customer ?? <Dash /> },
    { key: "product", header: "מוצר", hideBelow: "xl", cell: (row) => <span title={row.product ?? undefined} className="text-muted-foreground">{row.product ?? "—"}</span> },
    { key: "closedAt", header: "הושלמה", width: 104, sortable: true, cell: (row) => (row.closedAt ? <span className="num" title={dateTime(row.closedAt)}>{date(row.closedAt)}</span> : <Dash reason="אין משמרת בתקופה" />) },
    { key: "good", header: "תקינות / יעד", width: 124, numeric: true, sortable: true, cell: (row) => (goodText(row) ? <bdi dir="ltr" className="num">{goodText(row)}</bdi> : <Dash />) },
    { key: "gross", header: "ברוטו (ש:ד)", width: 92, numeric: true, sortable: true, value: (row) => row.grossMinutes, sum: true, formatTotal: hours, cell: (row) => <Duration minutes={row.grossMinutes} reason="אין משמרות בתקופה" /> },
    { key: "net", header: "נטו (ש:ד)", width: 88, numeric: true, sortable: true, value: (row) => row.netMinutes, sum: true, formatTotal: hours, cell: (row) => <Duration minutes={row.netMinutes} reason="אין משמרות בתקופה" /> },
    { key: "setup", header: "הכנה (ש:ד)", width: 88, numeric: true, hideBelow: "xl", value: (row) => row.setupMinutes, sum: true, formatTotal: hours, cell: (row) => <Duration minutes={row.setupMinutes} reason="אין משמרות בתקופה" /> },
    { key: "scrap", header: "פסולים", width: 76, numeric: true, cell: (row) => (row.scrap ? <Num value={row.scrap} /> : null) },
  ];
}

/**
 * Columns for the board's real width, not the viewport's (§5.4, §8.2): a pushed drawer (≥1280) or the ✦ dock can
 * shrink the board to ~560px while the viewport stays wide, so the viewport `hideBelow` classes kept every column and
 * clipped "תקינות / יעד" mid-value. With a measured width the viewport classes are dropped, and low-value columns go
 * in `DROP_ORDER` until the fixed widths fit. Before the first measure (SSR) the viewport classes still apply.
 */
const DROP_ORDER: Record<"open" | "done", string[]> = {
  open: ["lastReport", "product", "malfunctions", "customer"],
  done: ["setup", "product", "gross", "customer"],
};
const FLEX_MIN = 160;
const columnPx = (column: DataColumn<FloorRow>) => (typeof column.width === "number" ? column.width : column.minWidth ?? FLEX_MIN);

function fitColumns(columns: DataColumn<FloorRow>[], width: number | null, status: "open" | "done"): DataColumn<FloorRow>[] {
  if (!width) return columns;
  let kept = columns.map((column) => ({ ...column, hideBelow: undefined }));
  const total = () => kept.reduce((sum, column) => sum + columnPx(column), 0);
  for (const key of DROP_ORDER[status]) {
    if (total() <= width) break;
    // The customer narrows (truncated, full name in the tooltip) before it goes.
    if (key === "customer") {
      kept = kept.map((column) => (column.key === "customer" ? { ...column, width: 100 } : column));
      if (total() <= width) break;
    }
    kept = kept.filter((column) => column.key !== key);
  }
  return kept;
}

/** The element's content width, live (ResizeObserver); null until measured. */
function useElementWidth<T extends HTMLElement>() {
  const [width, setWidth] = useState<number | null>(null);
  const [node, setNode] = useState<T | null>(null);
  useEffect(() => {
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return [setNode, width] as const;
}

/** Excel: the filtered rows, header in row 1, typed columns, hours as decimals (§3.7). */
function exportSheets(rows: FloorRow[], status: "open" | "done"): XlsxSheet[] {
  const base = [
    { key: "number", label: "פק״ע", type: "id" as const },
    { key: "customer", label: "לקוח", type: "text" as const },
    { key: "product", label: "מוצר", type: "text" as const },
    { key: "due", label: "מועד אספקה", type: "date" as const },
  ];
  if (status === "done") {
    return [{
      name: "עבודות שהושלמו",
      columns: [
        ...base,
        { key: "closedAt", label: "הושלמה", type: "datetime" },
        { key: "good", label: "תקינות", type: "integer" },
        { key: "planned", label: "יעד", type: "integer" },
        { key: "scrap", label: "פסולים", type: "integer" },
        { key: "gross", label: "ברוטו (שעות)", type: "hours", sum: true },
        { key: "net", label: "נטו (שעות)", type: "hours", sum: true },
        { key: "setup", label: "הכנה (שעות)", type: "hours", sum: true },
      ],
      rows: rows.map((row) => ({
        number: row.number,
        customer: row.customer,
        product: row.product,
        due: row.due?.slice(0, 10) ?? null,
        closedAt: row.closedAt,
        good: row.good,
        planned: row.planned || null,
        scrap: row.scrap,
        gross: row.grossMinutes === null ? null : row.grossMinutes / 60,
        net: row.netMinutes === null ? null : row.netMinutes / 60,
        setup: row.setupMinutes === null ? null : row.setupMinutes / 60,
      })),
    }];
  }
  return [{
    name: "עבודות פתוחות",
    columns: [
      ...base,
      { key: "late", label: "ימי איחור", type: "integer" },
      { key: "station", label: "תחנה נוכחית", type: "text" },
      { key: "position", label: "שלב במסלול", type: "text" },
      { key: "good", label: "תקינות", type: "integer" },
      { key: "planned", label: "יעד", type: "integer" },
      { key: "scrap", label: "פסולים", type: "integer" },
      { key: "lastReport", label: "דיווח אחרון", type: "datetime" },
      { key: "malfunctions", label: "תקלות פתוחות", type: "integer" },
      { key: "note", label: "הערה", type: "text" },
    ],
    rows: rows.map((row) => {
      const shown = row.scheduledFor || row.missingSetup || row.routeState === "failed" ? { station: null, position: null } : routeDisplay(row.route);
      const note = row.scheduledFor
        ? `מתוזמן ל-${date(row.scheduledFor)}`
        : row.missingSetup
          ? "חסרה הגדרה"
          : row.routeState === "failed" ? "המסלול לא נטען" : null;
      return {
        number: row.number,
        customer: row.customer,
        product: row.product,
        due: row.due?.slice(0, 10) ?? null,
        late: row.dueDays !== null && row.dueDays < 0 ? -row.dueDays : null,
        station: shown.station,
        position: shown.position,
        // The board shows "—" for good/target without a target; a 0 there would read as a real count.
        good: row.planned || row.good ? row.good : null,
        // Unknown target is blank, never 0 (R5): the board shows "—" for it.
        planned: row.planned || null,
        scrap: row.scrap,
        lastReport: row.lastReportAt,
        malfunctions: row.openMalfunctions || null,
        note,
      };
    }),
  }];
}

export function FloorBoard() {
  const { hasAccess } = useAdminGuard();
  const { user } = usePortal();
  const isAdmin = user?.portal_role === "admin";
  const router = useRouter();
  const pathname = usePathname() || "/admin/jobs";
  const searchParams = useSearchParams();

  const status = searchParams.get("status") === "done" ? "done" : "open";
  const figureParam = searchParams.get("f");
  const figure: FloorFigure | null = status === "open" && isFloorFigure(figureParam) ? figureParam : null;
  const q = searchParams.get("q") ?? "";
  const customer = searchParams.get("customer");
  const station = searchParams.get("station");
  const tests = searchParams.get("tests") === "1";
  const jobKey = searchParams.get("job");
  const sort = parseSort(searchParams.get("sort"));
  const periodParam = searchParams.get("period");
  const period: PortalPeriod | null = isPortalPeriod(periodParam) ? periodParam : null;
  const customFrom = searchParams.get("from");
  const customTo = searchParams.get("to");

  const now = useMemo(() => new Date(), []);
  const thirtyDaysAgo = israelDay(new Date(now.getTime() - 29 * 86_400_000));
  // Done view: the chosen period; without one, the last 30 days ("הושלמו (30 יום)").
  const doneRange = period
    ? portalPeriodRange(period, now, { from: customFrom, to: customTo })
    : { from: thirtyDaysAgo, to: israelDay(now) };
  // Shifts are loaded from the earlier of the period start and 30 days ago, so the "done (30)" figure stays right.
  const sessionsSince = status === "done" && doneRange.from < thirtyDaysAgo ? doneRange.from : thirtyDaysAgo;

  const data = useFloorData({ enabled: hasAccess, sessionsSince });

  const [searchText, setSearchText] = useState(q);
  const [boardRef, boardWidth] = useElementWidth<HTMLDivElement>();
  // A board squeezed by the drawer or the dock (not by the viewport): one toolbar row, no inline nudge in the context.
  const narrowBoard = boardWidth !== null && boardWidth < 760;
  const [manualConfirm, setManualConfirm] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);

  const setParams = useCallback((patch: Record<string, string | null>, mode: "push" | "replace" = "replace") => {
    const next = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === "") next.delete(key);
      else next.set(key, value);
    }
    const query = next.toString();
    const href = query ? `${pathname}?${query}` : pathname;
    if (mode === "push") router.push(href, { scroll: false });
    else router.replace(href, { scroll: false });
  }, [pathname, router, searchParams]);

  // Typing writes ?q= after a short pause; the URL is the source of truth.
  useEffect(() => {
    if (searchText === q) return;
    const timer = window.setTimeout(() => setParams({ q: searchText.trim() || null }), 250);
    return () => window.clearTimeout(timer);
  }, [searchText, q, setParams]);

  const openRows = useMemo(() => data.rows.filter((row) => !row.done && (tests || !row.isTest)), [data.rows, tests]);
  const counts = useMemo(() => floorCounts(openRows, now), [openRows, now]);
  const stuck = useMemo(() => stuckCount(openRows, now), [openRows, now]);
  const doneLast30 = useMemo(() => {
    if (data.sessionsFailed) return null;
    return data.rows.filter((row) => row.done && (tests || !row.isTest) && row.closedAt && israelDay(new Date(row.closedAt)) >= thirtyDaysAgo).length;
  }, [data.rows, data.sessionsFailed, tests, thirtyDaysAgo]);
  const lastDone = useMemo(
    () => data.rows.reduce<string | null>((latest, row) => (row.done && row.closedAt && (!latest || row.closedAt > latest) ? row.closedAt : latest), null),
    [data.rows],
  );

  const filtered = useMemo(() => {
    const rows = filterFloorRows(data.rows, {
      status,
      figure,
      q,
      customer,
      station,
      tests,
      from: status === "done" ? doneRange.from : null,
      to: status === "done" ? doneRange.to : null,
    }, now);
    const effectiveSort: FloorSort = status === "done" && sort.key === "urgency" ? { key: "closedAt", dir: "desc" } : sort;
    return sortFloorRows(rows, effectiveSort);
  }, [data.rows, status, figure, q, customer, station, tests, doneRange.from, doneRange.to, sort, now]);

  const customers = useMemo(() => {
    const names = new Set<string>();
    for (const row of data.rows) if (row.customer && row.done === (status === "done")) names.add(row.customer);
    return Array.from(names).sort((a, b) => a.localeCompare(b, "he"));
  }, [data.rows, status]);
  const stations = useMemo(() => {
    const byId = new Map<string, string>();
    for (const row of data.rows) for (const item of row.items) for (const step of item.steps) byId.set(step.stationId, step.name);
    return Array.from(byId, ([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "he"));
  }, [data.rows]);

  const drawerRow = useMemo(() => findFloorRow(data.rows, jobKey), [data.rows, jobKey]);
  const closeDrawer = useCallback(() => setParams({ job: null }), [setParams]);

  /**
   * Row click → ?job= without scrolling the board back to the top (a plain Link / router.push would, because the
   * page segment changes with the search params). Modified clicks and controls inside the row keep their default.
   */
  const openFromRow = (target: EventTarget | null) => {
    if (!(target instanceof Element)) return null;
    if (target.closest("button, input, select, textarea, label, [role=button]:not(tr), [data-row-stop]")) return null;
    const anchor = target.closest("a");
    const row = target.closest("tbody tr, li");
    if (!row || (anchor && !row.contains(anchor))) return null;
    return row.querySelector<HTMLElement>("[data-job]")?.dataset.job ?? null;
  };
  const handleTableClick = (event: MouseEvent) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const number = openFromRow(event.target);
    if (!number) return;
    event.preventDefault();
    event.stopPropagation();
    setParams({ job: number }, "push");
  };
  const handleTableKey = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || !(event.target instanceof HTMLTableRowElement)) return;
    const number = event.target.querySelector<HTMLElement>("[data-job]")?.dataset.job;
    if (!number) return;
    event.preventDefault();
    event.stopPropagation();
    setParams({ job: number }, "push");
  };

  /* ---------- Figures ---------- */
  const figureHref = (key: FloorFigure | null) => {
    const next = new URLSearchParams(searchParams.toString());
    next.delete("status");
    next.delete("period");
    next.delete("from");
    next.delete("to");
    next.delete("job");
    if (key && key !== figure) next.set("f", key);
    else next.delete("f");
    const query = next.toString();
    return query ? `${pathname}?${query}` : pathname;
  };
  const doneHref = (() => {
    const next = new URLSearchParams(searchParams.toString());
    next.delete("f");
    next.delete("job");
    if (status === "done") {
      next.delete("status");
      next.delete("period");
      next.delete("from");
      next.delete("to");
    } else next.set("status", "done");
    const query = next.toString();
    return query ? `${pathname}?${query}` : pathname;
  })();

  const loadingFigures = data.loading;
  const figures: FigureItem[] = [
    ...FIGURE_KEYS.map((key): FigureItem => {
      const value = counts[key];
      const tone = key === "late" && value ? "late" : (key === "today" || key === "missingSetup") && value ? "due" : "neutral";
      return {
        key,
        label: FIGURE_LABELS[key],
        value: value === null ? "—" : int(value),
        tone,
        href: figureHref(key),
        active: figure === key,
        title: value === null ? "לא נטען: שגיאת נתונים" : FIGURE_TITLES[key],
      };
    }),
    {
      key: "done",
      label: FIGURE_LABELS.done,
      value: doneLast30 === null ? "—" : int(doneLast30),
      href: doneHref,
      active: status === "done",
      title: doneLast30 === null ? "לא נטען: שגיאת נתונים" : "עבודות שהמשמרת האחרונה שלהן הסתיימה ב-30 הימים האחרונים",
    },
  ];

  /* ---------- Chips ---------- */
  const chips: ActiveChip[] = [];
  if (status === "done") chips.push({ key: "status", label: "הושלמו", onRemove: () => setParams({ status: null, period: null, from: null, to: null }) });
  if (figure) chips.push({ key: "f", label: FIGURE_LABELS[figure], onRemove: () => setParams({ f: null }) });
  if (customer) chips.push({ key: "customer", label: `לקוח: ${customer}`, onRemove: () => setParams({ customer: null }) });
  if (station) chips.push({ key: "station", label: `תחנה: ${stations.find((entry) => entry.id === station)?.name ?? "—"}`, onRemove: () => setParams({ station: null }) });
  if (q) chips.push({ key: "q", label: `חיפוש: ${q}`, onRemove: () => { setSearchText(""); setParams({ q: null }); } });
  if (tests) chips.push({ key: "tests", label: "כולל עבודות בדיקה", onRemove: () => setParams({ tests: null }) });
  const clearAll = () => {
    setSearchText("");
    setParams({ status: null, f: null, customer: null, station: null, q: null, tests: null, period: null, from: null, to: null });
  };

  /* ---------- Header ---------- */
  const updated = data.fetchedAt ? `עודכן ${time(data.fetchedAt)}` : null;
  const contextText = status === "done"
    ? `${int(filtered.length)} הושלמו · ${period ? (period === "custom" ? `${date(doneRange.from)}–${date(doneRange.to)}` : PORTAL_PERIODS[period]) : "30 הימים האחרונים"}`
    : `${int(openRows.length)} פתוחות`;
  const lateCount = counts.late ?? 0;
  const nudge = status === "open" && lateCount > 0 ? (
    <AskChip
      variant="nudge"
      label={`${int(lateCount)} באיחור${stuck ? `, ${int(stuck)} תקועות באותה תחנה יותר מיום` : ""} ›`}
      prompt="איפה עומדת כל עבודה באיחור ולמה? טבלה עם פק״ע, לקוח, תחנה נוכחית, ימי איחור והדיווח האחרון, עם אקסל."
      requires="get_floor_progress_for_bina_order"
    />
  ) : null;

  const columns = useMemo(() => fitColumns(status === "done" ? doneColumns() : openColumns(), boardWidth, status), [status, boardWidth]);
  const tableSort: SortState | null = sort.key === "urgency" ? null : { key: sort.key, dir: sort.dir };
  const handleSort = (next: SortState) => setParams({ sort: `${next.key}.${next.dir}` });

  const filtersInUse = Boolean(figure || customer || station || q);
  const empty = status === "done" ? (
    <EmptyLine text={filtersInUse ? "אין עבודות שהושלמו שמתאימות לסינון." : "לא הושלמו עבודות בתקופה הזו."} action={filtersInUse ? <Button variant="link" size="sm" className="h-auto p-0" onClick={clearAll}>ניקוי הסינון</Button> : null} />
  ) : filtersInUse ? (
    <EmptyLine text="אין עבודות פתוחות שמתאימות לסינון." action={<Button variant="link" size="sm" className="h-auto p-0" onClick={clearAll}>ניקוי הסינון</Button>} />
  ) : (
    <EmptyLine
      text={`אין עבודות פתוחות.${lastDone ? ` אחרונה הושלמה ${date(lastDone)}.` : ""}`}
      action={<Link href="/admin/release" className="text-primary underline-offset-2 hover:underline">שחרור מ-BINA</Link>}
    />
  );

  const exportFilename = status === "done"
    ? xlsxFilename("עבודות שהושלמו", { search: q || customer, from: doneRange.from, to: doneRange.to })
    : xlsxFilename(figure ? `עבודות ${FIGURE_LABELS[figure]}` : "עבודות פתוחות", { search: q || customer, to: israelDay(now) });
  const filterWords: Record<string, string> = {
    "מצב": status === "done" ? "הושלמו" : "פתוחות",
    ...(figure ? { "סינון": FIGURE_LABELS[figure] } : {}),
    ...(customer ? { "לקוח": customer } : {}),
    ...(station ? { "תחנה": stations.find((entry) => entry.id === station)?.name ?? station } : {}),
    ...(q ? { "חיפוש": q } : {}),
    ...(tests ? { "עבודות בדיקה": "כלולות" } : {}),
  };

  return (
    <AppPage variant="fluid" className="space-y-3 lg:space-y-2.5">
      <PageHeader
        title="עבודות"
        context={
          <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="num">{contextText}</span>
            {updated ? <span className="num">· {updated}</span> : null}
            {data.refreshing ? <RefreshingHint /> : null}
            {nudge && !narrowBoard ? <span className="inline-flex items-center gap-1">· {nudge}</span> : null}
          </span>
        }
        primary={
          <Button asChild>
            <Link href="/admin/release">שחרור מ-BINA</Link>
          </Button>
        }
        exportSlot={
          <ExportButton<FloorRow>
            filename={exportFilename.replace(/\.xlsx$/, "")}
            sheets={exportSheets(filtered, status)}
            disabled={data.loading || filtered.length === 0}
            details={{
              title: status === "done" ? "עבודות שהושלמו" : "עבודות פתוחות",
              range: status === "done" ? `${date(doneRange.from)}–${date(doneRange.to)}` : undefined,
              filters: filterWords,
              generatedBy: user?.full_name ?? user?.email ?? undefined,
              source: "Gestelit: עבודות, משמרות ודיווחי רצפה",
              caveats: [
                "תקינות ופסולים נספרים בתחנה הסופית של כל מוצר.",
                ...(status === "done" ? ["ברוטו, נטו והכנה מסוכמים מהמשמרות שהסתיימו בתקופה."] : []),
                ...(data.routeFailed ? ["מסלול התחנות לא נטען בזמן הייצוא."] : []),
              ],
            }}
          />
        }
        overflow={[
          { label: "עבודה ידנית (חריג)…", onSelect: () => setManualConfirm(true), hidden: !isAdmin },
          { label: tests ? "הסתרת עבודות בדיקה" : "הצגת עבודות בדיקה", onSelect: () => setParams({ tests: tests ? null : "1" }) },
        ]}
        screen={{
          screen: "jobs",
          tab: status,
          filters: {
            ...(figure ? { סינון: FIGURE_LABELS[figure] } : {}),
            ...(status === "done" ? { מצב: "הושלמו" } : {}),
            ...(customer ? { לקוח: customer } : {}),
            ...(q ? { חיפוש: q } : {}),
          },
          counts: {
            late: counts.late ?? 0,
            dueToday: counts.today ?? 0,
            // For the ✦ registry: "זמן ברוטו מול נטו … שהושלמו" is hidden when no job finished in 30 days (§4.4).
            ...(doneLast30 === null ? {} : { done30: doneLast30 }),
            week: counts.week ?? 0,
            noShift: counts.noShift ?? 0,
            // "עבודות להיום בלי משמרת" asks about today's jobs only: hidden when none is due today without a shift.
            todayNoShift: counts.noShift === null ? 0 : openRows.filter((row) => matchesFigure(row, "today", now) && matchesFigure(row, "noShift", now)).length,
            missingSetup: counts.missingSetup ?? 0,
            stuck,
            rows: filtered.length,
          },
        }}
      />

      <FigureStrip items={figures} loading={loadingFigures} variant="grid" ariaLabel="מצב הרצפה" />

      <div className="flex flex-wrap items-center gap-2">
        <div className={cn("relative w-full", narrowBoard ? "sm:w-44" : "sm:w-64")}>
          <Search className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" aria-hidden />
          <Input
            type="search"
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
            placeholder="חיפוש פק״ע, לקוח או מוצר"
            aria-label="חיפוש עבודות"
            className={cn("h-9 ps-8 lg:h-8", tokens.input)}
          />
          {searchText ? (
            <button type="button" aria-label="ניקוי החיפוש" onClick={() => { setSearchText(""); setParams({ q: null }); }} className={cn("absolute end-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded hover:bg-sunken", tokens.focusRing)}>
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          ) : null}
        </div>
        <Select value={customer ?? "all"} onValueChange={(value) => setParams({ customer: value === "all" ? null : value })}>
          <SelectTrigger className={cn("h-9 w-[calc(50%-4px)] lg:h-8", narrowBoard ? "sm:w-36" : "sm:w-44")} aria-label="לקוח">
            <SelectValue placeholder="כל הלקוחות" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">כל הלקוחות</SelectItem>
            {customers.map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={station ?? "all"} onValueChange={(value) => setParams({ station: value === "all" ? null : value })}>
          <SelectTrigger className={cn("h-9 w-[calc(50%-4px)] lg:h-8", narrowBoard ? "sm:w-32" : "sm:w-40")} aria-label="תחנה">
            <SelectValue placeholder="כל התחנות" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">כל התחנות</SelectItem>
            {stations.map((entry) => <SelectItem key={entry.id} value={entry.id}>{entry.name}</SelectItem>)}
          </SelectContent>
        </Select>
        {status === "done" ? (
          <PeriodChips<PortalPeriod>
            value={period}
            presets={PORTAL_PERIOD_PRESETS}
            labels={PORTAL_PERIODS}
            from={customFrom}
            to={customTo}
            onChange={(change) => setParams({ period: change.period, from: change.period === "custom" ? change.from ?? null : null, to: change.period === "custom" ? change.to ?? null : null })}
            // The default window (no ?period=) is the last 30 days: it is a chip of its own, selected, so the range the
            // context line names is visibly the one in force.
            allLabel="30 יום"
            onAll={() => setParams({ period: null, from: null, to: null })}
          />
        ) : null}
        <ActiveFilterChips chips={chips} onClearAll={clearAll} />
        <span className={cn("ms-auto hidden items-center gap-2", !narrowBoard && "lg:inline-flex")}>
          <span className={kit.meta}>
            <bdi dir="ltr" className="num">{int(filtered.length)}</bdi> שורות
          </span>
          <AskChip label="טבלה אחרת…" prefill="טבלה של עבודות … לפי …" />
        </span>
      </div>

      {data.sessionsCapped && status === "done" ? (
        <p className={kit.meta}>מוצגות עבודות מ-1,000 המשמרות האחרונות בתקופה. לתקופה ארוכה יותר בחרו טווח קצר יותר.</p>
      ) : null}

      <div ref={boardRef} onClickCapture={handleTableClick} onKeyDownCapture={handleTableKey}>
      <DataTable<FloorRow>
        columns={columns}
        rows={filtered}
        rowKey={(row) => row.id}
        rowHref={(row) => {
          const next = new URLSearchParams(searchParams.toString());
          next.set("job", row.number);
          return `${pathname}?${next.toString()}`;
        }}
        selectedKey={drawerRow?.id ?? null}
        density="compact"
        sort={tableSort}
        onSortChange={handleSort}
        totals={status === "done" ? { label: "סה״כ" } : undefined}
        loading={data.loading}
        refreshing={data.refreshing}
        error={data.error}
        onRetry={data.reload}
        empty={empty}
        caption={status === "done" ? "עבודות שהושלמו" : "עבודות פתוחות לפי דחיפות"}
        screenContext={{ kind: "jobs", params: { status, figure, customer, station, q } }}
        mobileRow={(row) => <FloorMobileRow row={row} status={status} />}
      />
      </div>

      {data.routeFailed && !data.loading ? (
        <p className={kit.meta}>מסלול התחנות לא נטען; בעמודה מוצג &quot;—&quot;. הנתונים יתרעננו בעוד דקה.</p>
      ) : null}

      <JobDrawer row={drawerRow} open={Boolean(jobKey) && !data.loading} onClose={closeDrawer} onChanged={data.reload} />

      <AlertDialog open={manualConfirm} onOpenChange={setManualConfirm}>
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader>
            <AlertDialogTitle>עבודה ידנית (חריג)</AlertDialogTitle>
            <AlertDialogDescription>
              עבודות נכנסות לרצפה בשחרור פק״ע מ-BINA. עבודה ידנית מיועדת רק לעבודה שאינה קיימת ב-BINA, והיא לא תתעדכן מ-BINA.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>ביטול</AlertDialogCancel>
            <AlertDialogAction onClick={() => { setManualConfirm(false); setWizardOpen(true); }} className="bg-transparent text-foreground hover:bg-sunken border">
              המשך לעבודה ידנית
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <JobCreationWizard open={wizardOpen} onOpenChange={setWizardOpen} onComplete={async () => data.reload()} />
    </AppPage>
  );
}

/** Phone: "91018 · דפוס לוי" / "באיחור 5 ימ׳ · כריכה 3/5 · 1,200/2,500". */
function FloorMobileRow({ row, status }: { row: FloorRow; status: "open" | "done" }) {
  const dueResult = row.due ? due(row.due.slice(0, 10)) : null;
  const shown = routeDisplay(row.route);
  const facts = status === "done"
    ? [row.closedAt ? `הושלמה ${date(row.closedAt)}` : null, row.grossMinutes !== null ? `ברוטו ${hm(row.grossMinutes)}` : null, row.netMinutes !== null ? `נטו ${hm(row.netMinutes)}` : null]
    : [
      row.scheduledFor ? `מתוזמן ל-${date(row.scheduledFor)}` : row.missingSetup ? "חסרה הגדרה" : null,
      !row.scheduledFor && !row.missingSetup && row.routeState !== "failed" && shown.station ? `${shown.station} ${shown.position}` : null,
      goodText(row),
      row.openMalfunctions ? `${int(row.openMalfunctions)} תקלות` : null,
    ];
  return (
    <div className="min-w-0" data-job={row.number}>
      <div className="flex items-baseline justify-between gap-3 text-[15px]">
        <span className="min-w-0 truncate">
          <bdi dir="ltr" className="num font-medium">{row.number}</bdi>
          {row.customer ? <span> · {row.customer}</span> : null}
        </span>
      </div>
      <div className="mt-0.5 truncate text-[13px] text-muted-foreground">
        {status === "open" && dueResult ? (
          <span className={dueResult.tone === "late" ? "text-late" : dueResult.tone === "due" ? "text-due" : undefined}>{dueResult.text}</span>
        ) : null}
        {facts.filter(Boolean).map((fact, index) => (
          // good / target reads left to right ("6 / 100"), as in the desktop cell and the drawer.
          <span key={index}>{(status === "open" && dueResult) || index > 0 ? " · " : ""}{fact === goodText(row) ? <bdi dir="ltr" className="num">{fact}</bdi> : <bdi>{fact}</bdi>}</span>
        ))}
      </div>
    </div>
  );
}
