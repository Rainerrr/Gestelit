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
import { useBinaFreshness } from "@/components/kit/shell/freshness-chip";
import { portalPeriodRange } from "@/components/kit/page/period-chips";
import { AskChip } from "@/components/ai/ask-chip";
import { usePortal } from "@/contexts/PortalContext";
import { useNotification } from "@/contexts/NotificationContext";
import { canAccessHrRole } from "@/lib/auth/hr-access";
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

function useChangesOpen() {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(CHANGES_KEY);
    } catch {
      stored = null;
    }
    // Remembered choice first; otherwise open only when the viewport leaves room for the queue (1093×700 floor).
    const next = stored === "1" ? true : stored === "0" ? false : window.innerHeight >= 820;
    if (next !== true) queueMicrotask(() => setOpen(next));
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
        figure("late", "באיחור", prod?.late, { loading: production.loading, tone: "late", href: "/admin/jobs?due=late" }),
        figure("today", "להיום", prod?.dueToday, { loading: production.loading, tone: "due", href: "/admin/jobs?due=today" }),
        figure("release", "ממתינות לשחרור", toRelease, { loading: incoming.loading, href: "/admin/release" }),
        figure("malfunctions", "תקלות פתוחות", openMalfunctions, { loading: reports.loading, tone: "late", href: "/admin/reports?type=malfunction&status=open" }),
      ],
      exception: productionException,
    },
    {
      key: "sales",
      label: "מכירות",
      href: "/sales/team",
      figures: [
        figure("followups", "פולואפים באיחור", salesFigures?.overdueFollowUps, { loading: sales.loading, tone: "late", href: "/sales/activity?scope=team&followup=late" }),
        figure("quotes", "הצעות ללא תגובה", salesFigures?.staleQuotes, { loading: sales.loading, tone: "due", href: "/sales/team#quotes" }),
        figure("reports", "דיווחים היום", salesFigures?.reportsToday, { loading: sales.loading, href: "/sales/activity?period=today&scope=team" }),
      ],
      exception: sales.error && !salesFigures
        ? { text: <RowRetry text="נתוני המכירות לא זמינים" onRetry={sales.retry} /> }
        : salesFigures?.topStale
          ? { text: `${salesFigures.topStale.customer}: הצעה ממתינה ${salesFigures.topStale.days} ימים`, href: "/sales/team#quotes" }
          : null,
    },
    {
      key: "purchasing",
      label: "רכש וכספים",
      href: "/purchasing",
      figures: [
        figure("invoiceLines", "שורות חשבונית ספק · 7 ימים", purchasing.data?.linesThisWeek, { loading: purchasing.loading, href: `/purchasing?period=7d` }),
        figure("missingUnit", "שורות בלי יחידה", purchasing.data?.missingUnit, { loading: purchasing.loading, tone: "due", href: "/purchasing?quality=no_unit" }),
        // Decision Q2: never a debt figure on היום; the estimate lives on חשבוניות פתוחות.
        { key: "debt", label: "חוב לקוחות", value: DASH, title: "הערכה בלבד, ראו חשבוניות פתוחות", href: "/purchasing/finance" },
      ],
      exception: purchasing.error && !purchasing.data ? { text: <RowRetry onRetry={purchasing.retry} /> } : { text: "תשלומים לספקים: לא מסונכרן" },
    },
    ...(hr
      ? [{
          key: "people",
          label: "אנשים",
          href: "/admin/hr/attendance",
          figures: [
            figure("attendance", "לבדיקה בנוכחות", people_?.toCheck, {
              loading: people.loading,
              tone: "due",
              href: `/admin/hr/attendance?status=flagged${people_?.range ? `&from=${people_.range.from}&to=${people_.range.to}` : ""}`,
            }),
            figure("complaints", "פניות חדשות", people_?.newComplaints, { loading: people.loading, tone: "due", href: "/admin/hr/complaints?status=new" }),
          ],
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
            {
              key: "workers",
              label: "עובדים שדיווחו",
              value: floorData?.reporting != null && floorData.workers != null ? `${int(floorData.reporting)}/${int(floorData.workers)}` : DASH,
              title: floorData ? undefined : UNAVAILABLE,
              href: "/admin/workers",
            },
          ]
        : [],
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
  if (typeof purchasing.data?.missingUnit === "number") counts.missingUnit = purchasing.data.missingUnit;
  if (typeof people_?.toCheck === "number") counts.attendanceToCheck = people_.toCheck;
  if (typeof people_?.newComplaints === "number") counts.newComplaints = people_.newComplaints;

  const late = prod?.late ?? 0;
  const [changesOpen, setChangesOpen] = useChangesOpen();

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

      {/* 5 rows × 40px at ≥md (spec §6.1); the kit's 56px default would push the queue below the laptop fold. */}
      <FigureStrip variant="board" areas={areas} ariaLabel="תמונת העסק" className="md:[&>div]:min-h-10 md:[&>div]:py-1.5" />

      {/* Nudge + ✦ chips + the "מה השתנה מאתמול" disclosure: one 36px row at the laptop width (spec §6.1). */}
      <div className="-mx-4 flex min-h-9 items-center gap-2 overflow-x-auto px-4 [scrollbar-width:none] lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0">
        {late > 0 && prod ? (
          <AskChip
            variant="nudge"
            label={`${int(late)} עבודות באיחור${prod.noShift ? `, ${int(prod.noShift)} בלי משמרת` : ""}. להציג למה? ›`}
            prompt="אילו עבודות באיחור, למה, ובאיזו תחנה כל אחת תקועה? טבלה עם פק״ע, לקוח, תאריך אספקה, ימי איחור ותחנה נוכחית."
            requires="get_late_or_risky_work_orders"
            className="shrink-0 lg:me-2"
          />
        ) : null}
        {changes.length > 0 ? (
          <AskChip
            label="מה מזה דחוף?"
            prompt={`אלה השינויים מאתמול במסך היום:\n${changes.map((line) => `- ${line.text}`).join("\n")}\nמה מזה דחוף ולמה? תשובה קצרה.`}
            requires="get_late_or_risky_work_orders"
          />
        ) : null}
        <AskChip
          label="מכירות החודש מול חודש שעבר"
          prompt="מה סך החשבוניות ללקוחות מתחילת החודש עד היום, מול אותה תקופה בחודש שעבר? טבלה לפי לקוח עם שני הסכומים וההפרש."
          requires="get_sales_invoice_summary"
          roles={["admin"]}
        />
        <button
          type="button"
          aria-expanded={changesOpen}
          aria-controls="today-changes"
          onClick={() => setChangesOpen(!changesOpen)}
          className={cn("inline-flex min-h-9 shrink-0 items-center gap-1 rounded text-[13px] font-semibold lg:ms-auto", tokens.focusRing)}
        >
          {changesOpen ? <ChevronDown className="h-4 w-4" aria-hidden /> : <ChevronLeft className="h-4 w-4" aria-hidden />}
          מה השתנה מאתמול
          {!changesLoading ? <span className="num font-normal text-muted-foreground">({changes.length})</span> : null}
        </button>
      </div>

      {changesOpen ? (
        <section id="today-changes" aria-label="מה השתנה מאתמול" className="border-b pb-2">
          {changesLoading ? (
            <SkeletonRows count={3} variant="line" className="py-1" />
          ) : changes.length === 0 ? (
            <EmptyLine className="px-0 py-1" text="לא השתנה דבר מאתמול: אין פק״עות חדשות, עבודות שעברו לאיחור, תקלות או פניות חדשות." />
          ) : (
            <ul className="space-y-0.5">
              {changes.map((line) => (
                <li key={line.key}>
                  <Link href={line.href} className={cn("inline-flex min-h-6 items-center text-[13px] hover:underline", line.tone === "late" ? "text-late" : line.tone === "due" ? "text-due" : "text-foreground")}>
                    {line.text} ›
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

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
