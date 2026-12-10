"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import { ActiveFilterChips, type ActiveChip } from "@/components/kit/page/active-filter-chips";
import { FigureStrip, type FigureItem } from "@/components/kit/data/figure-strip";
import { DataTable, type DataColumn } from "@/components/kit/data/data-table";
import { ExportButton } from "@/components/kit/data/export-button";
import { Dash, DueCell, IdCell, Num } from "@/components/kit/data/cells";
import { StatusMark } from "@/components/kit/data/status-mark";
import { EmptyLine, RefreshingHint } from "@/components/kit/data/states";
import { useBinaFreshness } from "@/components/kit/shell/freshness-chip";
import { AskChip } from "@/components/ai/ask-chip";
import { kit, tokens } from "@/components/kit/tokens";
import { useAdminGuard } from "@/hooks/useAdminGuard";
import { usePortal } from "@/contexts/PortalContext";
import { cn } from "@/lib/utils";
import { binaStatus, date, due, int, time } from "@/lib/format/display";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
import type { XlsxSheet } from "@/lib/export/xlsx";
import { fetchBinaWorkOrderDetailApi, fetchBinaWorkOrdersApi } from "@/lib/api/bina";
import { BINA_OPERATIONAL_START } from "@/lib/bina/operational-scope";
import { useAssistantDock } from "@/components/ai/assistant-dock";
import {
  blockerWord,
  compareRelease,
  filterReleaseRows,
  isReleaseFigure,
  isReleaseView,
  RELEASE_FIGURE_LABELS,
  RELEASE_FIGURES,
  releaseCounts,
  toReleaseRow,
  type ReleaseFigure,
  type ReleaseRow,
  type ReleaseView,
  type WorkOrderRow,
} from "./release-data";
import { ReleaseSheet } from "./release-sheet";

/**
 * שחרור מ-BINA (admin spec §5.6): release PKAs to the floor (P1, P3, K3). Moved out of the "BINA data" screen.
 * PageHeader → underline tabs (?tab=waiting|all|released; the old ?view= is still read) → one row of FigureStrip
 * (filters ready · missing setup · due this week, ?f=) + search (?q=) → compact DataTable
 * with selection; the SelectionBar releases several PKAs in one pass through the release sheet.
 * ?binaId=&preset= (from מסלולים › "בניית מסלול חדש") opens the sheet for that PKA with that template.
 */

const PAGE = 200;
const CAP = 1000;

/** Page 1 gives the count; the other pages (up to CAP) are read in parallel, not one after another (perf). */
async function fetchAllWorkOrders(params: { incoming?: boolean }, signal: { cancelled: boolean }) {
  type Page = { rows?: WorkOrderRow[]; count?: number | null };
  const page = (offset: number) => fetchBinaWorkOrdersApi({ ...params, limit: PAGE, offset }) as Promise<Page>;
  const first = await page(0);
  if (signal.cancelled) return null;
  const rows: WorkOrderRow[] = [...(first.rows ?? [])];
  let total = typeof first.count === "number" ? first.count : rows.length;
  if (rows.length >= PAGE) {
    if (typeof first.count === "number") {
      const offsets: number[] = [];
      for (let offset = PAGE; offset < Math.min(total, CAP); offset += PAGE) offsets.push(offset);
      for (const next of await Promise.all(offsets.map(page))) rows.push(...(next.rows ?? []));
      if (signal.cancelled) return null;
    } else {
      // No count: page on until a short page, as before.
      while (rows.length < CAP) {
        const next = (await page(rows.length)).rows ?? [];
        if (signal.cancelled) return null;
        rows.push(...next);
        total = rows.length;
        if (next.length < PAGE) break;
      }
    }
  }
  return { rows, total };
}

type ListState = { rows: ReleaseRow[] | null; total: number; error: string | null; loading: boolean };
const EMPTY: ListState = { rows: null, total: 0, error: null, loading: true };
/** The scope start as every other date on screen (display.ts d.m.yyyy), not the long form; the year is Q5. */
const START_LABEL = date(BINA_OPERATIONAL_START);

export function ReleaseBoard() {
  const { hasAccess } = useAdminGuard();
  const { user } = usePortal();
  const router = useRouter();
  const pathname = usePathname() || "/admin/release";
  const searchParams = useSearchParams();
  const freshness = useBinaFreshness(hasAccess);
  const dock = useAssistantDock();

  // ?tab= is the PageTabs contract (§1.7, R13); ?view= is the earlier name and is still accepted for old links.
  const viewParam = searchParams.get("tab") ?? searchParams.get("view");
  const view: ReleaseView = isReleaseView(viewParam) ? viewParam : "waiting";
  const figureParam = searchParams.get("f");
  const figure: ReleaseFigure | null = isReleaseFigure(figureParam) ? figureParam : null;
  const q = searchParams.get("q") ?? "";
  const initialBinaId = searchParams.get("binaId");
  // מסלולים returns with ?binaId=&preset= (the old /admin/bina contract); ?presetId= is accepted too.
  const initialPresetId = searchParams.get("preset") ?? searchParams.get("presetId");

  const [waiting, setWaiting] = useState<ListState>(EMPTY);
  const [all, setAll] = useState<ListState>(EMPTY);
  const [reloadKey, setReloadKey] = useState(0);
  const [searchText, setSearchText] = useState(q);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [sheetRows, setSheetRows] = useState<ReleaseRow[]>([]);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetKey, setSheetKey] = useState(0);
  const deepLinkDone = useRef(false);
  const now = useMemo(() => new Date(), []);

  const setParams = useCallback((patch: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === "") next.delete(key);
      else next.set(key, value);
    }
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [pathname, router, searchParams]);

  // An old ?view= link becomes ?tab=, so the underline tab and the rows agree.
  const legacyView = searchParams.get("view");
  useEffect(() => {
    if (legacyView === null || searchParams.get("tab") !== null) return;
    setParams({ view: null, tab: isReleaseView(legacyView) && legacyView !== "waiting" ? legacyView : null });
  }, [legacyView, searchParams, setParams]);

  useEffect(() => {
    if (searchText === q) return;
    const timer = window.setTimeout(() => setParams({ q: searchText.trim() || null }), 250);
    return () => window.clearTimeout(timer);
  }, [searchText, q, setParams]);

  // Waiting PKAs first (the default view), then the full open list for "all" and "released". Read-only GETs.
  useEffect(() => {
    if (!hasAccess) return;
    const signal = { cancelled: false };
    setWaiting((current) => ({ ...current, loading: true, error: null }));
    setAll((current) => ({ ...current, loading: true, error: null }));
    // Both lists load together (the full list used to wait for the waiting one).
    fetchAllWorkOrders({ incoming: true }, signal)
      .then((result) => {
        if (result) setWaiting({ rows: result.rows.map((row) => toReleaseRow(row, now)), total: result.total, error: null, loading: false });
      })
      .catch(() => {
        if (!signal.cancelled) setWaiting((current) => ({ ...current, error: "לא הצלחנו לטעון את הפק״עות מ-BINA.", loading: false }));
      });
    fetchAllWorkOrders({}, signal)
      .then((result) => {
        if (result) setAll({ rows: result.rows.map((row) => toReleaseRow(row, now)), total: result.total, error: null, loading: false });
      })
      .catch(() => {
        if (!signal.cancelled) setAll((current) => ({ ...current, error: "לא הצלחנו לטעון את רשימת הפק״עות.", loading: false }));
      });
    return () => { signal.cancelled = true; };
  }, [hasAccess, reloadKey, now]);

  // Deep link from מסלולים: open the sheet for ?binaId= with ?presetId=.
  useEffect(() => {
    if (deepLinkDone.current || !initialBinaId) return;
    const source = waiting.rows?.find((row) => row.bina_id === initialBinaId) ?? all.rows?.find((row) => row.bina_id === initialBinaId);
    if (!source) {
      if (!waiting.rows || !all.rows) return;
      // Not in the open lists (older or beyond the cap): read that one PKA.
      deepLinkDone.current = true;
      fetchBinaWorkOrderDetailApi(initialBinaId)
        .then((detail) => {
          const order = (detail as { order?: WorkOrderRow | null }).order;
          if (!order || order.gestelit_job_id) return;
          setSheetRows([toReleaseRow(order, now)]);
          setSheetKey((key) => key + 1);
          setSheetOpen(true);
        })
        .catch(() => undefined);
      return;
    }
    deepLinkDone.current = true;
    if (source.released) return;
    setSheetRows([source]);
    setSheetKey((key) => key + 1);
    setSheetOpen(true);
  }, [initialBinaId, waiting.rows, all.rows, now]);

  const current: ListState = view === "waiting" ? waiting : all;
  const baseRows = useMemo(() => {
    const rows = current.rows ?? [];
    const scoped = view === "released" ? rows.filter((row) => row.released) : rows;
    return [...scoped].sort(compareRelease);
  }, [current.rows, view]);
  const shown = useMemo(() => filterReleaseRows(baseRows, { figure: view === "released" ? null : figure, q }, now), [baseRows, figure, q, view, now]);
  const counts = useMemo(() => releaseCounts(waiting.rows ?? [], now), [waiting.rows, now]);
  const releasedCount = all.rows ? all.rows.filter((row) => row.released).length : null;

  const openSheet = (rows: ReleaseRow[]) => {
    const releasable = rows.filter((row) => !row.released);
    if (!releasable.length) return;
    setSheetRows(releasable);
    setSheetKey((key) => key + 1);
    setSheetOpen(true);
  };

  /* ---------- Figures (filters on the waiting list) ---------- */
  const figureHref = (key: ReleaseFigure | null) => {
    const next = new URLSearchParams(searchParams.toString());
    next.delete("view");
    next.delete("tab");
    if (key && key !== figure) next.set("f", key);
    else next.delete("f");
    const query = next.toString();
    return query ? `${pathname}?${query}` : pathname;
  };
  // The waiting count is the tab's own count, so the band holds only figures that filter the waiting list.
  const figures: FigureItem[] = [
    ...RELEASE_FIGURES.map((key): FigureItem => ({
      key,
      label: RELEASE_FIGURE_LABELS[key],
      value: int(counts[key]),
      tone: key === "blocked" && counts.blocked ? "due" : "neutral",
      href: figureHref(key),
      active: view === "waiting" && figure === key,
      title: key === "ready" ? "בלי חסם בכותרת BINA: אפשר לבחור מסלול ולשחרר" : key === "blocked" ? "חסרים כמות, לקוח, תיאור או קבצים בכותרת BINA" : "מועד אספקה עד סוף השבוע (שבת), כולל באיחור",
    })),
  ];

  const chips: ActiveChip[] = [];
  if (figure && view !== "released") chips.push({ key: "f", label: RELEASE_FIGURE_LABELS[figure], onRemove: () => setParams({ f: null }) });
  if (q) chips.push({ key: "q", label: `חיפוש: ${q}`, onRemove: () => { setSearchText(""); setParams({ q: null }); } });

  /* ---------- Table ---------- */
  const columns: DataColumn<ReleaseRow>[] = [
    // Widths fit the 1093 surface (~835px with the checkbox) with "סטטוס BINA" shown: the BINA status is part of the
    // release decision (a PKA already "מוכן למשלוח" in BINA may not need a release), so no column hides below xl.
    { key: "number", header: "פק״ע", width: 72, cell: (row) => <IdCell value={row.work_order_id} /> },
    { key: "customer", header: "לקוח", width: 120, cell: (row) => <span title={row.customer_name ?? undefined}>{row.customer_name ?? <Dash />}</span> },
    { key: "title", header: "מוצר", minWidth: 120, cell: (row) => <span title={row.title ?? undefined} className="text-muted-foreground">{row.title ?? "—"}</span> },
    { key: "qty", header: "כמות", width: 72, numeric: true, cell: (row) => <Num value={row.bina_quantity} reason="לא סונכרן מ-BINA" /> },
    { key: "status", header: "סטטוס BINA", width: 112, cell: (row) => <span className="text-muted-foreground" title={row.status_text ?? undefined}>{binaStatus(row.status_text) || ""}</span> },
    { key: "due", header: "אספקה", width: 96, cell: (row) => <DueCell value={row.due_at} /> },
    view === "released"
      ? {
        key: "job",
        header: "עבודה",
        width: 150,
        cell: (row) => (
          <Link href={`/admin/jobs?job=${encodeURIComponent(row.gestelit_job_number ?? row.gestelit_job_id ?? "")}`} className="text-primary underline-offset-2 hover:underline">
            עבודה <bdi dir="ltr" className="num">{row.gestelit_job_number ?? ""}</bdi>
          </Link>
        ),
      }
      : {
        key: "blockers",
        header: "חסמים",
        width: 120,
        // A released row (the "all" tab) links to its job instead of a plain word.
        cell: (row) => (row.released
          ? (
            <Link href={`/admin/jobs?job=${encodeURIComponent(row.gestelit_job_number ?? row.gestelit_job_id ?? "")}`} className="text-[12px] text-primary underline-offset-2 hover:underline">
              שוחררה{row.gestelit_job_number ? <> · <bdi dir="ltr" className="num">{row.gestelit_job_number}</bdi></> : null}
            </Link>
          )
          : row.blockers.length ? <StatusMark tone="due" text={row.blockers.map(blockerWord).join(" · ")} title={row.blockers.join("\n")} /> : null),
      },
    {
      key: "action",
      header: "",
      width: 64,
      noExport: true,
      // A light text action that fits a 36px compact row (H4: one visible text action).
      cell: (row) => (row.released ? null : (
        <Button variant="ghost" size="sm" className="h-6 px-2 text-primary hover:text-primary" onClick={() => openSheet([row])}>שחרור</Button>
      )),
    },
  ];

  const selectedRows = shown.filter((row) => selected.has(row.bina_id) && !row.released);
  const releasedKeys = useMemo(() => new Set((all.rows ?? []).filter((row) => row.released).map((row) => row.bina_id)), [all.rows]);
  const exportRows = (rows: ReleaseRow[]): XlsxSheet[] => [{
    name: view === "released" ? "שוחררו" : view === "all" ? "כל הפק״עות" : "ממתינות לשחרור",
    columns: [
      { key: "number", label: "פק״ע", type: "id" },
      { key: "customer", label: "לקוח", type: "text" },
      { key: "title", label: "מוצר", type: "text" },
      { key: "qty", label: "כמות (BINA)", type: "integer" },
      { key: "status", label: "סטטוס BINA", type: "text" },
      { key: "received", label: "התקבלה", type: "date" },
      { key: "due", label: "מועד אספקה", type: "date" },
      { key: "blockers", label: "חסמים", type: "text" },
      { key: "job", label: "עבודה בגסטליט", type: "id" },
    ],
    rows: rows.map((row) => ({
      number: row.work_order_id,
      customer: row.customer_name,
      title: row.title,
      qty: row.bina_quantity,
      status: binaStatus(row.status_text) || null,
      received: row.received_at ?? null,
      due: row.due_at,
      blockers: row.blockers.join("; ") || null,
      job: row.gestelit_job_number,
    })),
  }];
  const exportDetails = {
    title: "שחרור מ-BINA",
    range: `מ-${START_LABEL}`,
    filters: {
      "תצוגה": view === "released" ? "שוחררו" : view === "all" ? "כל הפק״עות הפתוחות" : "ממתינות",
      ...(figure && view !== "released" ? { "סינון": RELEASE_FIGURE_LABELS[figure] } : {}),
      ...(q ? { "חיפוש": q } : {}),
    },
    generatedBy: user?.full_name ?? user?.email ?? undefined,
    source: "BINA (קריאה בלבד)",
    freshness: freshness ? `BINA עודכן ${date(freshness)} ${time(freshness)}` : undefined,
    caveats: ["החסמים בעמודה הם בדיקה מקדימה של כותרת הפק״ע; התצוגה המקדימה בשחרור קובעת."],
  };
  const capped = current.total > CAP;

  const binaTime = freshness ? `BINA ${time(freshness)}` : null;
  const context = (
    <span className="inline-flex flex-wrap items-center gap-x-2">
      {/* One label for screen, tooltip and Excel (spec §5.6 P1b). The year itself is open client question Q5. */}
      <span title={`פק״עות פתוחות ב-BINA מ-${START_LABEL}`}>מ-{START_LABEL}</span>
      <span className="num">· {waiting.rows ? `${int(counts.waiting)} ממתינות` : "טוען…"}</span>
      {binaTime ? <span className="num">· {binaTime}</span> : null}
      {counts.ready > 0 ? (
        <span>
          ·{" "}
          <AskChip
            variant="nudge"
            label={`${int(counts.ready)} פק״עות מוכנות לשחרור${counts.blocked ? `, ${int(counts.blocked)} חסרות הגדרה` : ""} ›`}
            prompt="מה מוכן לשחרור היום? טבלה של הפק״עות שממתינות לשחרור עם לקוח, מוצר, כמות, מועד אספקה ומה חוסם כל אחת."
            requires="get_new_bina_job_candidates"
          />
        </span>
      ) : null}
      {current.loading && current.rows ? <RefreshingHint /> : null}
    </span>
  );

  const empty = q || figure ? (
    <EmptyLine text="אין פק״עות שמתאימות לסינון." action={<Button variant="link" size="sm" className="h-auto p-0" onClick={() => { setSearchText(""); setParams({ q: null, f: null }); }}>ניקוי הסינון</Button>} />
  ) : view === "released" ? (
    <EmptyLine text="עוד לא שוחררו פק״עות פתוחות מ-BINA." />
  ) : (
    <EmptyLine text={`אין פק״עות שממתינות לשחרור. כל הפק״עות הפתוחות מ-${START_LABEL} כבר ברצפה.`} action={<Link href="/admin/jobs" className="text-primary underline-offset-2 hover:underline">לעבודות</Link>} />
  );

  return (
    <AppPage variant="fluid" className="space-y-3">
      <PageHeader
        title="שחרור מ-BINA"
        context={context}
        exportSlot={
          <ExportButton<ReleaseRow>
            filename={xlsxFilename("שחרור מ-BINA", { search: q, to: new Date() }).replace(/\.xlsx$/, "")}
            sheets={exportRows(shown)}
            details={exportDetails}
            disabled={!shown.length}
          />
        }
        tabs={{
          param: "tab",
          tabs: [
            { id: "waiting", label: "ממתינות", count: waiting.rows ? counts.waiting : null },
            { id: "all", label: "כל הפק״עות", count: all.rows ? all.rows.length : null },
            { id: "released", label: "שוחררו", count: releasedCount },
          ],
        }}
        screen={{
          screen: "release",
          tab: view,
          filters: { ...(figure ? { סינון: RELEASE_FIGURE_LABELS[figure] } : {}), ...(q ? { חיפוש: q } : {}) },
          counts: { waiting: counts.waiting, ready: counts.ready, blocked: counts.blocked, dueThisWeek: counts.week, rows: shown.length },
          freshness: freshness ?? undefined,
        }}
      />

      {/* Figures and search share one row from lg, so the first data row clears the laptop floor (R11, ≤310 with tabs). */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
      {view !== "released" ? <FigureStrip items={figures} loading={!waiting.rows} variant="grid" ariaLabel="פק״עות לשחרור" className="lg:min-w-0 lg:max-w-[540px] lg:flex-1" /> : null}

      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" aria-hidden />
          <Input
            type="search"
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
            placeholder="חיפוש פק״ע, לקוח או מוצר"
            aria-label="חיפוש פק״עות"
            className={cn("h-9 ps-8 lg:h-8", tokens.input)}
          />
          {searchText ? (
            <button type="button" aria-label="ניקוי החיפוש" onClick={() => { setSearchText(""); setParams({ q: null }); }} className={cn("absolute end-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded hover:bg-sunken", tokens.focusRing)}>
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          ) : null}
        </div>
        <ActiveFilterChips chips={chips} onClearAll={() => { setSearchText(""); setParams({ q: null, f: null }); }} />
        <span className="ms-auto hidden items-center gap-2 lg:inline-flex">
          <span className={kit.meta}><bdi dir="ltr" className="num">{int(shown.length)}</bdi> שורות</span>
          {counts.blocked > 0 ? <AskChip label="מה חוסם?" prompt="מה חוסם את הפק״עות שחסרה להן הגדרה? טבלה עם פק״ע, לקוח, החסם ומה צריך לתקן ב-BINA." requires="get_material_blockers" /> : null}
        </span>
      </div>
      </div>

      {capped ? <p className={kit.meta}>מוצגות {int(CAP)} הפק״עות הראשונות מתוך {int(current.total)}. חפשו לפי מספר או לקוח כדי למצוא פק״ע אחרת.</p> : null}

      <DataTable<ReleaseRow>
        columns={columns}
        rows={shown}
        rowKey={(row) => row.bina_id}
        density="compact"
        loading={current.loading && !current.rows}
        error={current.error}
        onRetry={() => setReloadKey((key) => key + 1)}
        empty={empty}
        caption="פק״עות לשחרור"
        selection={view === "released" ? undefined : {
          selected,
          // Released rows (the "all" tab) are not selectable: a tick on one is dropped at once.
          onChange: (next) => setSelected(new Set([...next].filter((key) => !releasedKeys.has(key)))),
          onAsk: () => {
            const picked = shown.filter((row) => selected.has(row.bina_id));
            const list = picked.slice(0, 20).map((row) => row.work_order_id).filter(Boolean).join(", ");
            dock.ask({
              label: `שאלו על ${int(picked.length)} שנבחרו`,
              prompt: `הפק״עות ${list} מ-BINA (נבחרו במסך השחרור): מה מצבן ב-BINA, מה חוסם כל אחת (חומרים, קבצים, הגדרה), ואילו מוכנות לשחרור לרצפה? טבלה.`,
            });
          },
          actions: selectedRows.length ? (
            <Button size="sm" onClick={() => openSheet(selectedRows)}>שחרור {int(selectedRows.length)}</Button>
          ) : null,
          onExport: () => void import("@/lib/export/xlsx").then(({ downloadWorkbook }) => downloadWorkbook(
            { sheets: exportRows(shown.filter((row) => selected.has(row.bina_id))), details: { ...exportDetails, rowCount: selected.size } },
            xlsxFilename("שחרור מ-BINA נבחרות", { to: new Date() }),
          )),
          label: (key) => {
            const row = shown.find((entry) => entry.bina_id === key);
            return row ? { type: "job", label: `פק״ע ${row.work_order_id ?? ""} · ${row.customer_name ?? ""}` } : null;
          },
        }}
        screenContext={{ kind: "release_candidates", params: { view, figure, q } }}
        mobileRow={(row) => (
          <div className="min-w-0">
            <div className="flex items-baseline justify-between gap-3 text-[15px]">
              <span className="min-w-0 truncate"><bdi dir="ltr" className="num font-medium">{row.work_order_id ?? ""}</bdi> · {row.customer_name ?? "—"}</span>
              {!row.released ? (
                <Button variant="outline" size="sm" className="h-9 shrink-0" onClick={() => openSheet([row])}>שחרור</Button>
              ) : null}
            </div>
            <div className="mt-0.5 truncate text-[13px] text-muted-foreground">
              {/* The delivery exception leads line 2: it is why the row sorts first (§3.2 phone row). */}
              {(() => {
                const dueWord = !row.released && row.due_at ? due(row.due_at) : null;
                return dueWord && dueWord.tone !== "neutral" ? <span className={cn("font-medium", dueWord.tone === "late" ? "text-late" : "text-due")}>{dueWord.text} · </span> : null;
              })()}
              {[row.title, row.bina_quantity ? `${int(row.bina_quantity)} יח׳` : null, row.blockers.length ? row.blockers.map(blockerWord).join(", ") : null, row.released && row.gestelit_job_number ? `עבודה ${row.gestelit_job_number}` : null].filter(Boolean).join(" · ")}
            </div>
          </div>
        )}
      />

      <p className="text-[12px] text-ink-3">
        המסך קורא מ-BINA בלבד. השחרור יוצר עבודה בגסטליט עם מסלול התחנות שבחרתם; הפק״ע ב-BINA אינה משתנה.
      </p>

      <ReleaseSheet
        key={sheetKey}
        rows={sheetRows}
        open={sheetOpen}
        onOpenChange={(open) => {
          setSheetOpen(open);
          if (!open && initialBinaId) setParams({ binaId: null, preset: null, presetId: null });
        }}
        initialPresetId={initialBinaId && sheetRows[0]?.bina_id === initialBinaId ? initialPresetId : null}
        onReleased={() => {
          setSelected(new Set());
          setReloadKey((key) => key + 1);
        }}
      />
    </AppPage>
  );
}
