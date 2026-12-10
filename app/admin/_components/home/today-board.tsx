"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { ChevronDown, ChevronLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { tokens } from "@/components/kit/tokens";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import { FigureStrip, type FigureArea, type FigureItem } from "@/components/kit/data/figure-strip";
import { EmptyLine, SkeletonRows } from "@/components/kit/data/states";
import { ExportButton } from "@/components/kit/data/export-button";
import { Spark } from "@/components/kit/data/spark";
import { useBinaFreshness } from "@/components/kit/shell/freshness-chip";
import { portalPeriodRange } from "@/components/kit/page/period-chips";
import { AskChip } from "@/components/ai/ask-chip";
import { usePortal } from "@/contexts/PortalContext";
import { useNotification } from "@/contexts/NotificationContext";
import { canAccessHrRole } from "@/lib/auth/hr-access";
import { headerChipsForScreen } from "@/lib/ai/screen-registry";
import { nudgeForScreen } from "@/lib/ai/nudges";
import { israelDate } from "@/lib/manufacturing/overview";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
import { DASH, UNAVAILABLE, date, freshness, int, shortDate, time, weekdayDate } from "@/lib/format/display";
import { cn } from "@/lib/utils";
import { useSource } from "./use-source";
import { WorkQueue, queueExportColumns } from "./work-queue";
import {
  addIsraelDays,
  changesSinceYesterday,
  currentStation,
  daysLate,
  israelDayOf,
  loadFloor,
  loadIncoming,
  loadPeople,
  loadProduction,
  loadPurchasing,
  loadReportCounts,
  loadSales,
  productionFigures,
  sparkDays,
  type ChangeLine,
} from "./today-data";

/**
 * היום (admin spec §5.2 / §6.1): the owner board. PageHeader → area board (5 rows) → nudge + ✦ chips + ⤓ queue →
 * "מה השתנה מאתמול" → תור העבודה (top 15). Every number is a link to the list that shows the same count.
 * No debt figure here (decision Q2: "—" with the estimate tooltip). Phone: area blocks, then "מה השתנה", no queue.
 */

const POLL_MS = 60_000;
const CHANGES_KEY = "gestelit:today:changes-open";

/** A figure that shows "—" with the reason while its source is unknown (R5). */
const figure = (key: string, label: string, value: number | null | undefined, options: Partial<FigureItem> & { loading?: boolean } = {}): FigureItem => {
  const { loading, ...rest } = options;
  const known = typeof value === "number" && !loading ? value : null;
  return {
    key,
    label,
    value: known !== null ? int(known) : DASH,
    title: known !== null ? undefined : loading ? "טוען…" : UNAVAILABLE,
    ...rest,
    // Tone only on a non-zero count (red = late, amber = due); an unknown figure is not a link.
    tone: known !== null && known > 0 ? rest.tone : undefined,
    href: known !== null ? rest.href : undefined,
  };
};

function RowRetry({ text = "לא הצלחנו לטעון", onRetry }: { text?: string; onRetry: () => void }) {
  return (
    <span className="text-muted-foreground">
      {text} ·{" "}
      <button type="button" onClick={onRetry} className="text-primary hover:underline">נסה שוב</button>
    </span>
  );
}

/** "משמרות שהסתיימו ביום · 14 יום: סה״כ 41 · שיא 9 · היום 0" for the spark's title and label. */
const sparkTitle = (what: string, values: Array<number | null> | null | undefined) => {
  const known = (values ?? []).filter((value): value is number => typeof value === "number");
  if (!known.length) return `${what} · 14 יום: ${UNAVAILABLE}`;
  const last = values?.[values.length - 1];
  return `${what} · 14 יום: סה״כ ${int(known.reduce((sum, value) => sum + value, 0))} · שיא ${int(Math.max(...known))} · היום ${typeof last === "number" ? int(last) : DASH}`;
};

/** The 64px 14-day spark of an area row (§6.1). An unknown series keeps the empty 64px slot so the column aligns. */
const areaSpark = (what: string, values: Array<number | null> | null | undefined, today: string) => {
  const title = sparkTitle(what, values);
  return (
    <span title={title} className="max-md:hidden">
      <Spark values={values ?? sparkDays(today).map(() => null)} width={64} height={16} min={0} title={title} label={title} />
    </span>
  );
};

function useChangesOpen() {
  // Open by default (§5.2 / §6.1 wireframe); closed only after the viewer collapsed it (remembered per browser).
  const [open, setOpen] = useState(true);
  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(CHANGES_KEY);
    } catch {
      stored = null;
    }
    if (stored === "0") queueMicrotask(() => setOpen(false));
  }, []);
  const change = (next: boolean) => {
    setOpen(next);
    try {
      window.localStorage.setItem(CHANGES_KEY, next ? "1" : "0");
    } catch {
      // Storage may be blocked; the section still toggles.
    }
  };
  return [open, change] as const;
}

export function TodayBoard() {
  const { user } = usePortal();
  const role = user?.portal_role ?? null;
  const hr = canAccessHrRole(role);
  const today = israelDate();
  const week = useMemo(() => portalPeriodRange("7d"), []);

  const production = useSource(loadProduction, "production", { pollMs: POLL_MS });
  // Sales figures come from the team adapters; a role without team view gets 401/403 once, then no row and no poll.
  const incoming = useSource(loadIncoming, "incoming", { pollMs: POLL_MS * 5 });
  const reports = useSource(loadReportCounts, "reports", { pollMs: POLL_MS });
  const sales = useSource(loadSales, "sales", { pollMs: POLL_MS * 5 });
  const purchasing = useSource((signal) => loadPurchasing(signal, week), `purchasing:${week.from}`, { pollMs: POLL_MS * 10 });
  const people = useSource(hr ? loadPeople : null, `people:${hr}`, { pollMs: POLL_MS * 5 });
  const floor = useSource(loadFloor, "floor", { pollMs: POLL_MS * 5 });
  const latestSync = useBinaFreshness();
  const { notifications } = useNotification();

  const prod = useMemo(() => (production.data ? productionFigures(production.data, today) : null), [production.data, today]);
  const toRelease = incoming.data?.count ?? null;
  const openMalfunctions = reports.data?.counts?.malfunction ?? null;

  const syncFresh = latestSync === undefined ? null : freshness(latestSync);
  const syncLateHours = syncFresh?.minutes != null && syncFresh.minutes >= 120 ? Math.floor(syncFresh.minutes / 60) : null;

  const yesterday = addIsraelDays(today, -1);
  const malfunctionsSince = notifications.filter((n) => n.notification_type === "report_malfunction" && (israelDayOf(n.created_at) ?? "") >= yesterday).length;
  const changes: ChangeLine[] = useMemo(
    () => changesSinceYesterday({ today, incoming: incoming.data?.rows, production: prod, malfunctionsSince, complaints: people.data?.complaints, syncLateHours }),
    [today, incoming.data, prod, malfunctionsSince, people.data, syncLateHours],
  );
  const changesLoading = production.loading || incoming.loading;

  /* ---------- Area board ---------- */
  const productionException = (() => {
    if (production.error && prod) return { text: <RowRetry text={`נתוני רצפה עד ${time(prod.fetchedAt)}`} onRetry={production.retry} /> };
    if (production.error) return { text: <RowRetry onRetry={production.retry} /> };
    const top = prod?.topLate;
    if (!top) return null;
    const station = currentStation(top);
    return { text: `${top.job.job_number} באיחור ${daysLate(top.job.due_date, today)} ימ׳${station ? ` · ${station}` : ""}`, href: `/admin/jobs?job=${encodeURIComponent(top.job.job_number)}` };
  })();

  const salesFigures = sales.data;
  const salesHidden = sales.forbidden && !salesFigures;
  const people_ = people.data;
  const floorData = floor.data;
  const lastShiftDay = israelDayOf(floorData?.lastShift ?? null);
  const floorReporting = (prod?.activeShifts ?? 0) > 0 || (lastShiftDay !== null && lastShiftDay >= yesterday);

  const areas: FigureArea[] = [
    {
      key: "production",
      label: "ייצור",
      href: "/admin/jobs",
      figures: [
        // עבודות reads ?f= (floor-data FloorFigure): the same open, non-test jobs and the same late/today rule.
        figure("late", "באיחור", prod?.late, { loading: production.loading, tone: "late", href: "/admin/jobs?f=late" }),
        figure("today", "להיום", prod?.dueToday, { loading: production.loading, tone: "due", href: "/admin/jobs?f=today" }),
        figure("release", "ממתינות לשחרור", toRelease, { loading: incoming.loading, href: "/admin/release" }),
        figure("malfunctions", "תקלות פתוחות", openMalfunctions, { loading: reports.loading, tone: "late", href: "/admin/reports?type=malfunction&status=open" }),
      ],
      spark: areaSpark("משמרות שהסתיימו ביום", floorData?.shiftsPerDay, today),
      exception: productionException,
    },
    ...(salesHidden ? [] : [{
      key: "sales",
      label: "מכירות",
      href: "/sales/team",
      figures: [
        // The activity feed reads ?due=overdue (no period): the open follow-up statuses past their date, the same set
        // the team summary counts (sales team "באיחור" uses the same link).
        figure("followups", "פולואפים באיחור", salesFigures?.overdueFollowUps, { loading: sales.loading, tone: "late", href: "/sales/activity?scope=team&due=overdue" }),
        figure("quotes", "הצעות ללא תגובה", salesFigures?.staleQuotes, { loading: sales.loading, tone: "due", href: "/sales/team#quotes" }),
        figure("reports", "דיווחים היום", salesFigures?.reportsToday, { loading: sales.loading, href: "/sales/activity?scope=team&period=today" }),
      ],
      spark: areaSpark("דיווחי מכירות ביום", salesFigures?.reportsPerDay, today),
      exception: sales.error && !salesFigures
        ? { text: <RowRetry text="נתוני המכירות לא זמינים" onRetry={sales.retry} /> }
        : salesFigures?.topStale
          ? { text: `${salesFigures.topStale.customer}: הצעה ממתינה ${salesFigures.topStale.days} ימים`, href: "/sales/team#quotes" }
          : null,
    } satisfies FigureArea]),
    {
      key: "purchasing",
      label: "רכש וכספים",
      href: "/purchasing",
      figures: [
        figure("invoiceLines", "שורות חשבונית ספק · 7 ימים", purchasing.data?.linesThisWeek, { loading: purchasing.loading, href: `/purchasing?period=7d` }),
        // The ledger reads ?flag=nounit (its "שורות ללא יחידה" figure), over its default period, as this count does.
        figure("missingUnit", "שורות בלי יחידה", purchasing.data?.missingUnit, { loading: purchasing.loading, tone: "due", href: "/purchasing?flag=nounit" }),
        // Decision Q2: never a debt figure on היום; the estimate lives on חשבוניות פתוחות.
        { key: "debt", label: "חוב לקוחות", value: DASH, title: "הערכה בלבד, ראו חשבוניות פתוחות", href: "/purchasing/finance" },
      ],
      // No daily series for supplier lines yet: the empty slot keeps the spark column aligned.
      spark: areaSpark("שורות חשבונית ספק ביום", null, today),
      exception: purchasing.error && !purchasing.data ? { text: <RowRetry onRetry={purchasing.retry} /> } : { text: "תשלומים לספקים: לא מסונכרן" },
    },
    ...(hr
      ? [{
          key: "people",
          label: "אנשים",
          href: "/admin/hr/attendance",
          figures: [
            // The attendance board's "לבדיקה" filter over the same Sunday-first week (it reads ?week=, not from/to).
            figure("attendance", "לבדיקה בנוכחות", people_?.toCheck, {
              loading: people.loading,
              tone: "due",
              href: `/admin/hr/attendance?status=flagged${people_?.week ? `&week=${people_.week}` : ""}`,
            }),
            figure("complaints", "פניות חדשות", people_?.newComplaints, { loading: people.loading, tone: "due", href: "/admin/hr/complaints?status=new" }),
          ],
          spark: areaSpark("ימי עבודה לבדיקה", people_?.flaggedPerDay, today),
          exception: people.error && !people_ ? { text: <RowRetry onRetry={people.retry} /> } : null,
        } satisfies FigureArea]
      : []),
    {
      key: "floor",
      label: "רצפה",
      href: "/admin/workers",
      figures: floorReporting
        ? [
            figure("shifts", "משמרות פתוחות עכשיו", prod?.activeShifts, { loading: production.loading, href: "/admin/jobs" }),
            // Plain text: no workers filter shows "ever opened a shift" (עובדים' "בלי דיווח" is a 30-day window), so
            // a link would open a list with a different count (§8.3 every figure is a filter of the same count).
            {
              key: "workers",
              label: "עובדים שדיווחו",
              value: floorData?.reporting != null && floorData.workers != null ? `${int(floorData.reporting)}/${int(floorData.workers)}` : DASH,
              title: floorData ? "עובדים פעילים שפתחו משמרת ברצפה לפחות פעם אחת, מתוך כל העובדים הפעילים" : UNAVAILABLE,
            },
          ]
        : [],
      spark: areaSpark("עובדים שדיווחו ביום", floorData?.workersPerDay, today),
      exception: floor.error && !floorData
        ? { text: <RowRetry onRetry={floor.retry} /> }
        : floor.loading
          ? { text: "…" }
          : floorReporting
            ? { text: `דיווח אחרון ${lastShiftDay === today && floorData?.lastShift ? `היום ${time(floorData.lastShift)}` : floorData?.lastShift ? shortDate(floorData.lastShift) : DASH} · פוסטרים`, href: "/admin/stations/posters" }
            : {
                text: [
                  "הרצפה עוד לא מדווחת",
                  `דיווח אחרון ${floorData?.lastShift ? shortDate(floorData.lastShift) : "—"}`,
                  floorData?.reporting != null && floorData.workers != null ? `עובדים שדיווחו ${int(floorData.reporting)}/${int(floorData.workers)}` : null,
                  "פוסטרים",
                ].filter(Boolean).join(" · "),
                href: "/admin/stations/posters",
              },
    },
  ];

  /* ---------- Header ---------- */
  const syncText = latestSync === undefined
    ? null
    : latestSync === null
      ? <span className="text-late">BINA לא מסונכרן</span>
      : (
        <Link href="/admin/settings/sync" title={syncFresh?.text} className={cn("hover:underline", syncFresh?.tone === "late" ? "text-late" : syncFresh?.tone === "due" ? "text-due" : undefined)}>
          BINA עודכן {israelDayOf(latestSync) === today ? time(latestSync) : `${shortDate(latestSync)} ${time(latestSync)}`}
        </Link>
      );
  const context: ReactNode = (
    <span className="num">
      יום {weekdayDate(today)}
      {syncText ? <> · {syncText}</> : null}
    </span>
  );

  const counts: Record<string, number> = {};
  if (prod) Object.assign(counts, { late: prod.late, dueToday: prod.dueToday, noShift: prod.noShift, needsSetup: prod.needsSetup, rows: prod.rows.length });
  if (typeof toRelease === "number") counts.toRelease = toRelease;
  if (typeof openMalfunctions === "number") counts.openMalfunctions = openMalfunctions;
  if (typeof salesFigures?.overdueFollowUps === "number") counts.overdueFollowUps = salesFigures.overdueFollowUps;
  // 0 = the sales source is not readable for this role (403): lets the registry hide the sales chip in search/dock too.
  if (salesHidden) counts.salesReadable = 0;
  else if (salesFigures) counts.salesReadable = 1;
  if (typeof purchasing.data?.missingUnit === "number") counts.missingUnit = purchasing.data.missingUnit;
  if (typeof people_?.toCheck === "number") counts.attendanceToCheck = people_.toCheck;
  if (typeof people_?.newComplaints === "number") counts.newComplaints = people_.newComplaints;

  const [changesOpen, setChangesOpen] = useChangesOpen();

  // ✦ one chip set per screen (lib/ai/screen-registry.ts), in the order search and the dock show it. The ⤓ export
  // chip is the queue's own "⤓ ייצוא" on the table title row. The sales chip is dropped while sales is not readable.
  // The "מה השתנה מאתמול" chip is dropped here: the section of the same name sits right under the chips (search and
  // the dock still offer it).
  const nudge = role ? nudgeForScreen("today", { role, counts }) : null;
  // §4.2: the header row is the nudge plus at most ONE ✦ chip; the others are in the dock's empty state.
  const chips = role
    ? headerChipsForScreen("today", { role, counts, filters: {} }, {
        nudge: Boolean(nudge),
        // The nudge already asks "why are the late jobs late": the one chip asks something else.
        exclude: (chip) => chip.id === "since-yesterday" || (chip.id === "late-why" && Boolean(nudge)) || (chip.id === "sales-month" && salesHidden),
      })
    : [];
  const changesToggle = (
    <button
      type="button"
      aria-expanded={changesOpen}
      aria-controls="today-changes"
      onClick={() => setChangesOpen(!changesOpen)}
      className={cn("inline-flex min-h-7 shrink-0 items-center gap-1 rounded text-[13px] font-semibold", tokens.focusRing)}
    >
      {changesOpen ? <ChevronDown className="h-4 w-4" aria-hidden /> : <ChevronLeft className="h-4 w-4" aria-hidden />}
      מה השתנה מאתמול
      {!changesLoading ? <span className="num font-normal text-muted-foreground">({changes.length})</span> : null}
    </button>
  );

  return (
    <AppPage variant="fluid" className="space-y-3">
      <PageHeader
        title="היום"
        context={context}
        actions={[
          <Button key="weekly" asChild variant="outline" size="sm">
            <Link href="/admin/weekly">השבוע ›</Link>
          </Button>,
        ]}
        screen={{ screen: "today", filters: {}, counts, freshness: syncFresh?.text }}
      />

      {/*
        5 rows × 40px at ≥md (spec §6.1). The figures column is a fixed 380px so the 64px sparks line up as a column;
        on the phone an area block shows its first 2 figures, then the exception link (§6.1 phone).
        The kit moves the exception to its own line under a 900px-wide board (the dock open). At the client laptop
        (1093, board ≈836px) that doubled every row and pushed the queue below the fold (§5.2: ≥5 queue rows), so a
        board ≥800px keeps label · figures · spark · exception on one 40px line, the sentence truncated.
      */}
      <FigureStrip
        variant="board"
        areas={areas}
        ariaLabel="תמונת העסק"
        className={cn(
          "md:[&>div]:min-h-10 md:[&>div]:py-1.5 md:[&>div>div]:w-[380px] md:[&>div>div]:shrink-0 max-md:[&>div>div>*:nth-child(n+3)]:hidden",
          "md:[@container_(min-width:800px)]:[&>div]:!flex-nowrap md:[@container_(min-width:800px)]:[&_.figure-board-exception]:!basis-auto md:[@container_(min-width:800px)]:[&_.figure-board-exception]:!ms-auto",
        )}
      />

      {/*
        Nudge + ✦ chips: one 36px row at the laptop width (§6.1). Below xl the chips scroll inside their own strip
        (faded at the end) rather than wrap, so the queue keeps its rows above the fold.
      */}
      {nudge || chips.length ? (
        <div className="-mx-4 flex min-h-9 min-w-0 items-center gap-2 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:px-0 max-xl:md:[mask-image:linear-gradient(to_left,#000_calc(100%_-_32px),transparent)] xl:flex-wrap xl:overflow-visible">
          {nudge ? <AskChip variant="nudge" label={nudge.text} prompt={nudge.prompt} requires={nudge.requires} className="shrink-0 md:me-2" /> : null}
          {chips.map((chip) => (
            <AskChip key={chip.id} label={chip.label} prompt={chip.prompt} requires={chip.requires} roles={chip.roles} />
          ))}
        </div>
      ) : null}

      {/*
        "מה השתנה מאתמול": open by default, collapse remembered. md+: the title and its linked lines share one wrapping
        line (the §5.2 wireframe), so the queue keeps ≥5 rows above the fold at 1093×700. Phone: a heading, then a list.
      */}
      <section aria-label="מה השתנה מאתמול" className="flex flex-col gap-x-4 md:flex-row md:flex-wrap md:items-center">
        {changesToggle}
        {changesOpen ? (
          <div id="today-changes" className="min-w-0 md:flex-1">
            {changesLoading ? (
              <SkeletonRows count={1} variant="line" className="py-1 md:max-w-md" />
            ) : changes.length === 0 ? (
              <EmptyLine className="px-0 py-1" text="לא השתנה דבר מאתמול: אין פק״עות חדשות, עבודות שעברו לאיחור, תקלות או פניות חדשות." />
            ) : (
              <ul className="space-y-0.5 md:flex md:flex-wrap md:items-center md:gap-x-4 md:space-y-0">
                {changes.map((line) => (
                  <li key={line.key}>
                    <Link href={line.href} className={cn("inline-flex min-h-6 items-center text-[13px] hover:underline", tokens.focusRing, line.tone === "late" ? "text-late" : line.tone === "due" ? "text-due" : "text-foreground")}>
                      {line.text} ›
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
      </section>

      {/* Phone: no work queue (it sits behind the עבודות tab). */}
      <div className="hidden md:block">
        <WorkQueue
          rows={prod?.rows ?? null}
          loading={production.loading}
          refreshing={production.refreshing}
          error={production.error}
          onRetry={production.retry}
          exportSlot={
            <ExportButton
              filename={xlsxFilename("תור העבודה", { from: today })}
              columns={queueExportColumns}
              rows={prod?.rows ?? []}
              disabled={!prod?.rows.length}
              details={{ title: "תור העבודה", range: date(today), source: "Gestelit · עבודות פתוחות ברצפה", filters: { "היקף": "עבודות פתוחות או עם משמרת פעילה, ללא עבודות בדיקה" } }}
            />
          }
        />
      </div>
    </AppPage>
  );
}
