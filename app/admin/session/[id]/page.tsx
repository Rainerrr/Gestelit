"use client";

import { Suspense, useCallback, useEffect, useMemo, useState, use } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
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
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import { Section } from "@/components/kit/page/section";
import { FigureStrip, type FigureItem } from "@/components/kit/data/figure-strip";
import { DataTable, type DataColumn } from "@/components/kit/data/data-table";
import { ExportButton } from "@/components/kit/data/export-button";
import { CompareBar } from "@/components/kit/data/compare-bar";
import { Dash, Duration, Num } from "@/components/kit/data/cells";
import { StatusMark } from "@/components/kit/data/status-mark";
import { EmptyLine, InlineError, RefreshingHint, SkeletonRows } from "@/components/kit/data/states";
import { AskChip } from "@/components/ai/ask-chip";
import { FloorMessageSheetFromUrl } from "@/components/chat/chat-ui";
import { kit } from "@/components/kit/tokens";
import { useAdminGuard } from "@/hooks/useAdminGuard";
import { useSessionTimeline } from "@/hooks/useSessionTimeline";
import { useRealtimeSession } from "@/lib/hooks/useRealtimeSession";
import { useLiveDuration } from "@/lib/hooks/useLiveDuration";
import { useStatusDictionary } from "../../_components/status-dictionary";
import { calculateSessionFlags, minimumGoodPerHour, type RatedSpeedOptions } from "@/lib/utils/session-flags";
import { SESSION_FLAG_THRESHOLDS } from "@/lib/config/session-flags";
import { date, dateTime, hm, int, shortDate, time } from "@/lib/format/display";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
import type { XlsxSheet } from "@/lib/export/xlsx";
import type { StationReason } from "@/lib/types";
import { buildSessionEvents, buildTimeStrip, KIND_LABELS, sessionMinutes, type EventKind, type SessionEvent } from "./_components/session-events";
import { SessionTimeStrip } from "./_components/session-time-strip";

/**
 * משמרת (admin spec §5.5): what happened in one shift, for gross/net disputes (P6).
 * PageHeader (station · worker; back to the job) → FigureStrip (gross · net · setup · stoppage · good · scrap; the
 * time figures filter the events) → the shift along the clock → CompareBar with its own legend → events (⤓).
 * A force-closed shift reads "נסגרה אוטומטית", never "completed". Ending a live shift is in ⋯ with a confirm.
 */

type Props = { params: Promise<{ id: string }> };

const eventColumns: DataColumn<SessionEvent>[] = [
  { key: "at", header: "שעה", width: 64, cell: (row) => <span className="num" title={dateTime(row.at)}>{time(row.at)}</span> },
  {
    key: "event",
    header: "אירוע",
    width: 168,
    cell: (row) => (
      <span className="inline-flex min-w-0 items-center gap-2">
        <span className="truncate">{row.event}</span>
        {row.mark ? <StatusMark tone={row.mark.tone} text={row.mark.text} /> : null}
      </span>
    ),
  },
  { key: "reason", header: "סיבה / פירוט", cell: (row) => <span className="text-muted-foreground" title={row.reason ?? undefined}>{row.reason ?? ""}</span> },
  { key: "minutes", header: "משך (ש:ד)", width: 84, numeric: true, cell: (row) => (row.minutes === null ? null : <Duration minutes={row.minutes} />) },
  { key: "worker", header: "עובד", width: 140, hideBelow: "lg", cell: (row) => row.worker ?? "" },
];

export default function SessionDetailPage({ params }: Props) {
  const { id: sessionId } = use(params);
  const { hasAccess } = useAdminGuard();
  const [stationReasons, setStationReasons] = useState<StationReason[] | null>(null);
  const [ratedSpeed, setRatedSpeed] = useState<RatedSpeedOptions>({});
  const [endOpen, setEndOpen] = useState(false);
  const [ending, setEnding] = useState(false);
  const [endError, setEndError] = useState<string | null>(null);
  const [kind, setKind] = useState<EventKind | null>(null);
  const [image, setImage] = useState<string | null>(null);

  const { session, isLoading, isRefreshing, connectionState, error, refresh } = useRealtimeSession({
    sessionId: hasAccess ? sessionId : null,
    enabled: hasAccess,
  });
  const { statuses } = useStatusDictionary(session?.stationId ? [session.stationId] : []);

  // Station reasons (malfunction labels) and the rated speed for "מתחת לתקן" (G16): read-only GETs.
  useEffect(() => {
    if (!session?.stationId) return;
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(`/api/admin/stations/${session.stationId}`, { credentials: "include" });
        if (!response.ok || cancelled) return;
        const data = await response.json();
        setStationReasons(data.station?.station_reasons ?? null);
        const rated = Number(data.station?.rated_units_per_hour);
        if (rated > 0) {
          const settingsResponse = await fetch("/api/admin/hr/settings", { credentials: "include" }).catch(() => null);
          const settings = settingsResponse?.ok ? await settingsResponse.json().catch(() => null) : null;
          const lowOutputPct = Number(settings?.settings?.lowOutputPct);
          if (!cancelled) setRatedSpeed({ ratedUnitsPerHour: rated, lowOutputPct: lowOutputPct > 0 ? lowOutputPct : undefined });
        }
      } catch {
        /* labels fall back to the description */
      }
    })();
    return () => { cancelled = true; };
  }, [session?.stationId]);

  const timeline = useSessionTimeline({
    sessionId: session?.id ?? null,
    startedAt: session?.startedAt ?? null,
    endedAt: session?.endedAt ?? null,
    currentStatus: session?.currentStatus ?? null,
    stationId: session?.stationId ?? null,
    statusDefinitions: statuses,
  });

  const isActive = session?.status === "active" && !session?.endedAt;
  const { seconds: liveSeconds } = useLiveDuration(session?.startedAt ?? new Date().toISOString(), session?.endedAt ?? null);

  // Reload the timeline when the live shift changes status.
  const lastChange = session?.lastStatusChangeAt ?? null;
  const reloadTimeline = timeline.reload;
  useEffect(() => {
    if (lastChange) void reloadTimeline();
  }, [lastChange]); // eslint-disable-line react-hooks/exhaustive-deps

  const events = useMemo(
    () => (session ? buildSessionEvents({ session, segments: timeline.segments, statuses, stationReasons }) : []),
    [session, timeline.segments, statuses, stationReasons],
  );
  const shownEvents = useMemo(() => {
    if (!kind) return events;
    if (kind === "scrap") return events.filter((event) => event.kind === "scrap");
    return events.filter((event) => event.kind === kind || (kind === "stoppage" && event.kind === "malfunction"));
  }, [events, kind]);

  const stripParts = useMemo(
    () => (timeline.startTs && timeline.endTs ? buildTimeStrip(timeline.segments, statuses, timeline.startTs, timeline.endTs) : []),
    [timeline.segments, timeline.startTs, timeline.endTs, statuses],
  );

  const handleEnd = useCallback(async () => {
    setEnding(true);
    setEndError(null);
    try {
      const response = await fetch(`/api/admin/sessions/${sessionId}/end`, { method: "POST", credentials: "include" });
      if (!response.ok) throw new Error("END_FAILED");
      setEndOpen(false);
      await refresh();
    } catch {
      setEndError("סיום המשמרת נכשל. נסו שוב.");
    } finally {
      setEnding(false);
    }
  }, [sessionId, refresh]);

  if (isLoading || (!session && !error)) {
    return (
      <AppPage variant="fluid" className="space-y-3">
        <PageHeader title="משמרת" back={{ href: "/admin/jobs", label: "עבודות" }} showTitleOnPhone />
        <FigureStrip loading items={["ברוטו", "נטו", "הכנה", "השבתה", "תקינות", "פסולים"].map((label) => ({ key: label, label, value: "—" }))} variant="grid" />
        <div className={kit.surface}><SkeletonRows count={8} variant="row" /></div>
      </AppPage>
    );
  }

  if (error || !session) {
    return (
      <AppPage variant="fluid" className="space-y-3">
        <PageHeader title="משמרת" back={{ href: "/admin/jobs", label: "עבודות" }} showTitleOnPhone />
        <InlineError text={error === "SESSION_NOT_FOUND" ? "המשמרת לא נמצאה." : "לא הצלחנו לטעון את המשמרת."} onRetry={error === "SESSION_NOT_FOUND" ? undefined : () => void refresh()} />
      </AppPage>
    );
  }

  const minutes = sessionMinutes(session, isActive ? liveSeconds : undefined);
  const flags = calculateSessionFlags(session, session.stoppageTimeSeconds, session.setupTimeSeconds, ratedSpeed);
  const forced = Boolean(session.forcedClosedAt);
  const stoppageLimit = Math.round(SESSION_FLAG_THRESHOLDS.stoppageTimeSeconds / 60);
  const setupLimit = Math.round(SESSION_FLAG_THRESHOLDS.setupTimeSeconds / 60);
  const scrapLimit = SESSION_FLAG_THRESHOLDS.maxScrap;
  // Any scrap is flagged (threshold 1); "מעל סף" (red) only when it is above the threshold, "בסף" (amber) at it.
  const scrapOver = flags.highScrap && session.totalScrap > scrapLimit;
  const jobHref = `/admin/jobs?job=${encodeURIComponent(session.jobNumber || session.jobId)}`;

  // Date and clock range in one LTR run (§1.7), so it reads "7.12 14:02–16:17" like the time strip under it.
  const range = `${shortDate(session.startedAt)} ${time(session.startedAt)}–${session.endedAt ? time(session.endedAt) : "עכשיו"}`;
  const marks = [
    forced ? <StatusMark key="forced" tone="muted" text="נסגרה אוטומטית" title={`המערכת סגרה את המשמרת ב-${dateTime(session.forcedClosedAt)}`} /> : null,
    session.status === "aborted" && !forced ? <StatusMark key="aborted" tone="muted" text="בוטלה" /> : null,
    isActive ? <StatusMark key="active" tone="neutral" text="פעילה" /> : null,
    flags.highScrap ? <StatusMark key="scrap" tone={scrapOver ? "late" : "due"} text={scrapOver ? "פסולים מעל סף" : "פסולים בסף"} title={`סף: ${int(scrapLimit)} פסולים למשמרת`} /> : null,
    flags.lowProduction ? <StatusMark key="low" tone="due" text="מתחת לתקן" title={`פחות מ-${int(Math.round(minimumGoodPerHour(ratedSpeed)))} תקינות לשעת ייצור`} /> : null,
    isActive && connectionState !== "connected" ? <span key="conn" className="text-[12px] text-muted-foreground">{connectionState === "error" ? "העדכון החי נותק" : "מתחבר מחדש…"}</span> : null,
  ].filter(Boolean);

  const kindFigure = (key: EventKind) => ({
    onSelect: () => setKind((current) => (current === key ? null : key)),
    active: kind === key,
  });
  const figures: FigureItem[] = [
    { key: "gross", label: "ברוטו", value: hm(minutes.gross), title: "זמן השעון מפתיחת המשמרת עד סגירתה" },
    { key: "net", label: "נטו", value: hm(minutes.net), title: "ברוטו פחות הכנה והשבתה", ...kindFigure("production") },
    { key: "setup", label: "הכנה", value: hm(minutes.setup), tone: flags.highSetup ? "due" : "neutral", title: `סף: ${int(setupLimit)} דק׳`, ...kindFigure("setup") },
    { key: "stoppage", label: "השבתה", value: hm(minutes.stoppage), tone: flags.highStoppage ? "due" : "neutral", title: `סף: ${int(stoppageLimit)} דק׳`, ...kindFigure("stoppage") },
    { key: "good", label: "תקינות", value: int(session.totalGood) },
    { key: "scrap", label: "פסולים", value: int(session.totalScrap), sub: `סף ${int(scrapLimit)}`, tone: scrapOver ? "late" : flags.highScrap ? "due" : "neutral", ...kindFigure("scrap") },
  ];

  const exportSheets: XlsxSheet[] = [{
    name: "אירועים",
    columns: [
      { key: "at", label: "זמן", type: "datetime" },
      { key: "event", label: "אירוע", type: "text" },
      { key: "reason", label: "סיבה / פירוט", type: "text" },
      { key: "hours", label: "משך (שעות)", type: "hours" },
      { key: "worker", label: "עובד", type: "text" },
      { key: "mark", label: "מצב", type: "text" },
    ],
    rows: events.map((event) => ({
      at: event.at,
      event: event.event,
      reason: event.reason,
      hours: event.minutes === null ? null : event.minutes / 60,
      worker: event.worker,
      mark: event.mark?.text ?? null,
    })),
  }];

  const title = `משמרת · ${session.stationName} · ${session.workerName}`;
  const periods = session.productionPeriods ?? [];

  return (
    <AppPage variant="fluid" className="space-y-3">
      <PageHeader
        title={title}
        showTitleOnPhone
        back={{ href: jobHref, label: `עבודה ${session.jobNumber}` }}
        context={
          <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
            {session.endedAt ? <bdi dir="ltr" className="num">{range}</bdi> : <span className="num"><bdi dir="ltr">{`${shortDate(session.startedAt)} ${time(session.startedAt)}`}</bdi>–עכשיו</span>}
            <span>·</span>
            <Link href={jobHref} className="hover:underline">עבודה <bdi dir="ltr" className="num">{session.jobNumber}</bdi></Link>
            {marks.length ? <span className="inline-flex flex-wrap items-center gap-x-2">· {marks}</span> : null}
            {isRefreshing ? <RefreshingHint /> : null}
          </span>
        }
        exportSlot={
          <ExportButton<SessionEvent>
            label="ייצוא אירועים"
            filename={xlsxFilename(`משמרת ${session.stationName} ${session.workerName}`, { from: session.startedAt, to: session.endedAt ?? new Date() }).replace(/\.xlsx$/, "")}
            sheets={exportSheets}
            disabled={events.length === 0}
            details={{
              title: `משמרת ${session.stationName} · ${session.workerName}`,
              range: `${dateTime(session.startedAt)}–${session.endedAt ? dateTime(session.endedAt) : "פעילה"}`,
              filters: { "עבודה": session.jobNumber, "תחנה": session.stationName, "עובד": session.workerName },
              source: "Gestelit: סטטוסים ודיווחי רצפה של המשמרת",
              caveats: [
                `ברוטו ${hm(minutes.gross)} · נטו ${hm(minutes.net)} · הכנה ${hm(minutes.setup)} · השבתה ${hm(minutes.stoppage)}.`,
                ...(forced ? ["המשמרת נסגרה אוטומטית על ידי המערכת."] : []),
              ],
            }}
          />
        }
        overflow={[
          { label: "סיום המשמרת…", onSelect: () => setEndOpen(true), hidden: !isActive },
          { label: "הודעה לרצפה", href: session.stationId ? `/admin/session/${session.id}?message=1&station=${encodeURIComponent(session.stationId)}` : `/admin/session/${session.id}?message=1` },
        ]}
        screen={{
          screen: "jobs",
          filters: { משמרת: title, עבודה: session.jobNumber },
          counts: { gross: minutes.gross, net: minutes.net, setup: minutes.setup, stoppage: minutes.stoppage, good: session.totalGood, scrap: session.totalScrap },
          selection: [{ type: "session", id: session.id, label: title }],
        }}
      />

      <FigureStrip items={figures} variant="grid" ariaLabel="סיכום המשמרת" />

      <div className="grid gap-4 lg:grid-cols-[1fr_auto] lg:items-start">
        {timeline.isLoading && !stripParts.length ? (
          <SkeletonRows count={2} variant="line" />
        ) : timeline.error ? (
          <InlineError text="ציר המשמרת לא נטען." onRetry={() => void timeline.reload()} />
        ) : (
          <SessionTimeStrip parts={stripParts} startTs={timeline.startTs ?? 0} endTs={timeline.endTs ?? 0} live={isActive} />
        )}
        <div className="space-y-1">
          <CompareBar
            actual={session.totalGood}
            target={session.plannedQuantity}
            scrap={session.totalScrap}
            width={160}
            labels={{ actual: "תקינות", scrap: "פסולות" }}
          />
          <p className="text-[12px] text-ink-3">{session.plannedQuantity ? "יעד: כמות המוצר בעבודה" : "לא הוגדר יעד לעבודה"}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <AskChip
          label="זמן ברוטו מול נטו בעבודה הזו"
          prompt={`זמן ברוטו מול נטו בעבודה ${session.jobNumber}: לפי תחנה ולפי משמרת, עם זמני הכנה והשבתה. טבלה עם אקסל.`}
          scope={{ sessionId: session.id, jobNumber: session.jobNumber }}
        />
        {kind ? (
          <button type="button" onClick={() => setKind(null)} className="inline-flex h-8 items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-3 text-[13px] text-primary">
            {KIND_LABELS[kind as keyof typeof KIND_LABELS] ?? kind} ✕
          </button>
        ) : null}
      </div>

      <Section title="אירועים" count={shownEvents.length} refreshing={timeline.isLoading && events.length > 0}>
        <DataTable<SessionEvent>
          columns={[
            ...eventColumns,
            {
              key: "image",
              header: "",
              width: 64,
              noExport: true,
              cell: (row) => (row.imageUrl ? (
                <Button variant="link" size="sm" className="h-auto p-0 text-[13px]" onClick={() => setImage(row.imageUrl)}>תמונה</Button>
              ) : null),
            },
          ]}
          rows={shownEvents}
          rowKey={(row) => row.id}
          density="compact"
          loading={timeline.isLoading && events.length === 0}
          error={timeline.error ? "האירועים לא נטענו." : null}
          onRetry={() => void timeline.reload()}
          empty={<EmptyLine text={kind ? `אין אירועי ${KIND_LABELS[kind as keyof typeof KIND_LABELS] ?? ""} במשמרת.` : "לא נרשמו סטטוסים או דיווחים במשמרת."} />}
          screenContext={{ kind: "sessions", params: { sessionId: session.id, filter: kind } }}
          mobileRow={(row) => (
            <div className="min-w-0">
              <div className="flex items-baseline justify-between gap-3 text-[15px]">
                <span className="truncate">{row.event}{row.mark ? ` · ${row.mark.text}` : ""}</span>
                <span className="shrink-0 num">{row.minutes === null ? "" : hm(row.minutes)}</span>
              </div>
              <div className="mt-0.5 truncate text-[13px] text-muted-foreground"><span className="num">{time(row.at)}</span>{row.reason ? ` · ${row.reason}` : ""}</div>
            </div>
          )}
        />
      </Section>

      {periods.length ? (
        <Section title="ייצור לפי מוצר" count={periods.length}>
          <DataTable
            columns={[
              { key: "item", header: "מוצר", minWidth: 120, cell: (period) => <span title={period.jobItemName}>{period.jobItemName}</span> },
              {
                key: "time",
                header: "זמן",
                width: 112,
                cell: (period) => (period.endedAt
                  ? <bdi dir="ltr" className="num">{time(period.startedAt)}–{time(period.endedAt)}</bdi>
                  : <span className="num"><bdi dir="ltr">{time(period.startedAt)}</bdi>–עכשיו</span>),
              },
              { key: "good", header: "תקינות במשמרת", width: 112, numeric: true, cell: (period) => <Num value={period.quantityGood} /> },
              { key: "scrap", header: "פסולים במשמרת", width: 112, numeric: true, cell: (period) => (period.quantityScrap ? <Num value={period.quantityScrap} /> : null) },
              {
                // The legend ("243 תקינות · 1 פסולות / 5,000") needs ~190px next to the bar; the column gives it room
                // and "מוצר" takes the rest, so the target is never cut at the surface edge.
                key: "step",
                header: "בתחנה, כל המשמרות / יעד",
                width: 296,
                truncate: false,
                hideBelow: "lg",
                cell: (period) => <CompareBar actual={period.stepTotalGood} target={period.plannedQuantity} scrap={period.stepTotalScrap} width={64} />,
              },
            ]}
            rows={periods}
            rowKey={(period) => `${period.jobItemId}-${period.startedAt}`}
            density="compact"
            empty={<EmptyLine text="לא דווחה כמות במשמרת." />}
          />
        </Section>
      ) : null}

      <p className="text-[12px] text-ink-3">
        {/* Codes are LTR tokens: isolated and unbroken, so "VIS-BND" never splits or reorders on a phone. */}
        נפתחה {dateTime(session.startedAt)}{session.endedAt ? ` · נסגרה ${dateTime(session.endedAt)}` : ""} · תחנה {session.stationName}
        {session.stationCode ? <> <span className="whitespace-nowrap">(<bdi dir="ltr">{session.stationCode}</bdi>)</span></> : null} · עובד {session.workerName}
        {session.workerCode ? <> <span className="whitespace-nowrap">(<bdi dir="ltr" className="num">{session.workerCode}</bdi>)</span></> : null}
        {session.plannedQuantity === null ? null : ` · יעד העבודה ${int(session.plannedQuantity)}`}
        {forced ? ` · נסגרה אוטומטית ${date(session.forcedClosedAt)}` : ""}
      </p>

      <AlertDialog open={endOpen} onOpenChange={setEndOpen}>
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader>
            <AlertDialogTitle>לסיים את המשמרת?</AlertDialogTitle>
            <AlertDialogDescription>המשמרת של {session.workerName} בתחנה {session.stationName} תסתיים עכשיו.</AlertDialogDescription>
          </AlertDialogHeader>
          {endError ? <p role="alert" className="text-[13px] text-late">{endError}</p> : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={ending}>ביטול</AlertDialogCancel>
            <AlertDialogAction onClick={(event) => { event.preventDefault(); void handleEnd(); }} disabled={ending} className="bg-transparent text-late hover:bg-late-tint">
              {ending ? "מסיים…" : "סיום המשמרת"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={Boolean(image)} onOpenChange={(open) => !open && setImage(null)}>
        <DialogContent className="max-w-3xl p-2">
          <DialogTitle className="sr-only">תמונה מהדיווח</DialogTitle>
          {image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={image} alt="תמונה מהדיווח" className="max-h-[80vh] w-full rounded object-contain" />
          ) : <Dash />}
        </DialogContent>
      </Dialog>
      {/* הודעה לרצפה (§5.11), opened from ⋯ through ?message=1&station=<id>. */}
      <Suspense fallback={null}>
        <FloorMessageSheetFromUrl />
      </Suspense>
    </AppPage>
  );
}
