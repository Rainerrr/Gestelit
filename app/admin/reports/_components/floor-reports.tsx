"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import { PageTabs } from "@/components/kit/page/page-tabs";
import { Section } from "@/components/kit/page/section";
import { ScopeSwitch } from "@/components/kit/page/scope-switch";
import {
  PeriodChips,
  PORTAL_PERIODS,
  PORTAL_PERIOD_PRESETS,
  isPortalPeriod,
  portalPeriodRange,
  type PortalPeriod,
} from "@/components/kit/page/period-chips";
import { FigureStrip, type FigureItem } from "@/components/kit/data/figure-strip";
import { DataTable, type DataColumn } from "@/components/kit/data/data-table";
import { Duration, Num, Pct } from "@/components/kit/data/cells";
import { StatusMark } from "@/components/kit/data/status-mark";
import { EmptyLine } from "@/components/kit/data/states";
import { InCellBar } from "@/components/kit/data/in-cell-bar";
import { DetailDrawer } from "@/components/kit/data/detail-drawer";
import { ExportButton } from "@/components/kit/data/export-button";
import { useToast } from "@/components/kit/feedback/toast";
import { AskChip } from "@/components/ai/ask-chip";
import { useAdminGuard } from "@/hooks/useAdminGuard";
import {
  deleteReportAdminApi,
  fetchGeneralReportsAdminApi,
  fetchMalfunctionReportsAdminApi,
  fetchRecentSessionsAdminApi,
  fetchScrapReportsAdminApi,
  updateReportStatusAdminApi,
} from "@/lib/api/admin-management";
import type { CompletedSession } from "@/lib/data/admin-dashboard";
import type { ReportStatus, ReportWithDetails } from "@/lib/types";
import { date, dateTime, hm, int, pct, shortDate, time } from "@/lib/format/display";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
import type { XlsxSheet } from "@/lib/export/xlsx";
import { ConfirmDialog, RowMenu, ToolbarSelect, useUrlParams } from "@/app/admin/stations/_components/floor-ui";
import { ReasonsSheet } from "./reasons-sheet";
import {
  TYPE_LABELS,
  TYPE_TABS,
  dayBounds,
  downtimeByStation,
  nextAction,
  openMinutes,
  repeatedMalfunctions,
  scrapBy,
  scrapPareto,
  scrapTotals,
  sortInbox,
  statusText,
  statusWord,
  toFloorReport,
  type DowntimeRow,
  type FloorReport,
  type FloorReportType,
  type ParetoRow,
  type ScrapGroupRow,
} from "./floor-reports-data";

/**
 * דיווחי רצפה `/admin/reports` (admin spec §5.7, §6.9): one inbox for malfunctions, general and scrap reports,
 * with where the time (downtime per station) and the scrap (by reason) go.
 * Order (R1): PageHeader → type tabs (?type=) with the period chips on the same row → FigureStrip → two analysis
 * tables → inbox table (its own station / open filters). At 1093×700 the first analysis row sits near the §3.5 budget
 * and the inbox heading is above the fold.
 * URL state: ?type= · ?status=open · ?period= (+ ?from&to) · ?station= · ?id= (drawer).
 * No POST on view (R14): reads are GETs; status changes and deletes only on a click.
 */

const OPEN_LOOKBACK_DAYS = 90;
const REFRESH_MS = 60_000;
const SESSION_LIMIT = 1000;

type Loaded = { reports: FloorReport[]; sessions: CompletedSession[]; at: number; sessionsCapped: boolean };

/** Station-grouped API payloads → one list (lib/data/reports is server code; this is the client copy). */
const flatten = (groups: { reports: ReportWithDetails[] }[] | undefined) => (groups ?? []).flatMap((group) => group.reports);

const isType = (value: string | null): value is FloorReportType => value === "malfunction" || value === "general" || value === "scrap";

export function FloorReports() {
  const { hasAccess } = useAdminGuard();
  const { toast } = useToast();
  const { get, set, searchParams } = useUrlParams();

  const typeParam = get("type");
  const type: FloorReportType | "all" = isType(typeParam) ? typeParam : "all";
  const status = get("status") === "open" ? "open" : "all";
  const periodParam = get("period");
  const period: PortalPeriod = isPortalPeriod(periodParam) ? periodParam : "7d";
  const customFrom = get("from");
  const customTo = get("to");
  const stationFilter = get("station") ?? "";
  const openId = get("id");

  const range = useMemo(() => portalPeriodRange(period, new Date(), { from: customFrom, to: customTo }), [period, customFrom, customTo]);

  const [data, setData] = useState<Loaded | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sessionsError, setSessionsError] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<FloorReport | null>(null);
  const [reasonsOpen, setReasonsOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const requestRef = useRef(0);

  const load = useCallback(async (mode: "initial" | "refresh") => {
    const request = (requestRef.current += 1);
    if (mode === "initial") setLoading(true);
    else setRefreshing(true);
    setError(null);
    const { start, end } = dayBounds(range.from, range.to);
    // Open reports stay in the inbox whatever the period: read back far enough to catch them.
    const lookback = new Date(Math.min(start.getTime(), Date.now() - OPEN_LOOKBACK_DAYS * 86_400_000));
    try {
      const [malfunctions, general, scrap, sessions] = await Promise.all([
        fetchMalfunctionReportsAdminApi({ includeArchived: true, since: lookback, until: end, limit: 500 }),
        fetchGeneralReportsAdminApi({ since: lookback, until: end, limit: 500 }),
        fetchScrapReportsAdminApi({ since: lookback, until: end, limit: 500 }),
        fetchRecentSessionsAdminApi({ since: start, until: end, limit: SESSION_LIMIT })
          .then((result) => ({ ok: true as const, sessions: result.sessions }))
          .catch(() => ({ ok: false as const, sessions: [] as CompletedSession[] })),
      ]);
      if (request !== requestRef.current) return;
      const raw = [
        ...flatten(malfunctions.stations),
        ...flatten(malfunctions.archived),
        ...general.reports,
        ...flatten(scrap.stations),
      ];
      const seen = new Set<string>();
      const reports: FloorReport[] = [];
      for (const report of raw) {
        if (seen.has(report.id)) continue;
        seen.add(report.id);
        const row = toFloorReport(report);
        const created = new Date(row.createdAt).getTime();
        const changed = row.statusChangedAt ? new Date(row.statusChangedAt).getTime() : created;
        // Keep every open report, and handled ones opened or closed inside the period.
        if (row.isOpen || (created >= start.getTime() && created <= end.getTime()) || (changed >= start.getTime() && changed <= end.getTime())) reports.push(row);
      }
      setSessionsError(!sessions.ok);
      setData({ reports, sessions: sessions.sessions, at: Date.now(), sessionsCapped: sessions.sessions.length >= SESSION_LIMIT });
      setNow(Date.now());
    } catch {
      if (request !== requestRef.current) return;
      setError("לא הצלחנו לטעון את הדיווחים.");
    } finally {
      if (request === requestRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [range.from, range.to]);

  useEffect(() => {
    if (hasAccess !== true) return;
    void load(data ? "refresh" : "initial");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasAccess, load]);

  useEffect(() => {
    if (hasAccess !== true) return;
    const timer = setInterval(() => void load("refresh"), REFRESH_MS);
    return () => clearInterval(timer);
  }, [hasAccess, load]);

  /* ---------- Derived ---------- */
  const reports = useMemo(() => data?.reports ?? [], [data]);
  const sessions = useMemo(() => data?.sessions ?? [], [data]);
  // The station filter lives on the inbox: the analysis tables rank every station, so filtering them to one station
  // would leave a single row. Figures and analysis read all the period's shifts.

  const stationOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const report of reports) if (report.stationId && report.stationName) map.set(report.stationId, report.stationName);
    for (const session of sessions) if (session.stationId) map.set(session.stationId, session.stationName);
    return Array.from(map, ([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, "he"));
  }, [reports, sessions]);
  const stationLabel = stationOptions.find((option) => option.value === stationFilter)?.label ?? "";

  const byStation = useMemo(() => (stationFilter ? reports.filter((r) => r.stationId === stationFilter) : reports), [reports, stationFilter]);
  const typeCounts = useMemo(() => {
    const counts: Record<FloorReportType, number> = { malfunction: 0, general: 0, scrap: 0 };
    // What each tab lists under the current status filter (open only, or all in the period).
    for (const report of byStation) if (status === "all" || report.isOpen) counts[report.type] += 1;
    return counts;
  }, [byStation, status]);

  const inbox = useMemo(
    () => sortInbox(byStation.filter((r) => (type === "all" || r.type === type) && (status === "all" || r.isOpen))),
    [byStation, type, status],
  );

  const openAll = byStation.filter((r) => r.isOpen).length;
  const openMalfunctions = byStation.filter((r) => r.type === "malfunction" && r.isOpen);
  const longOpen = openMalfunctions.some((r) => (openMinutes(r, now) ?? 0) > 60);
  const downtime = useMemo(() => downtimeByStation(sessions), [sessions]);
  const downtimeTotal = downtime.reduce((sum, row) => sum + row.minutes, 0);
  const { start: rangeStart } = dayBounds(range.from, range.to);
  const periodReports = byStation.filter((r) => new Date(r.createdAt).getTime() >= rangeStart.getTime());
  const pareto = useMemo(() => scrapPareto(periodReports), [periodReports]);
  const scrap = useMemo(() => scrapTotals(sessions), [sessions]);
  const scrapStations = useMemo(() => scrapBy(sessions, "station"), [sessions]);
  const scrapJobs = useMemo(() => scrapBy(sessions, "job"), [sessions]);
  const repeat = repeatedMalfunctions(byStation, now - 7 * 86_400_000);

  const selected = openId ? reports.find((r) => r.id === openId) ?? null : null;

  /* ---------- Actions ---------- */
  const changeStatus = async (report: FloorReport, next: ReportStatus) => {
    setBusyId(report.id);
    try {
      await updateReportStatusAdminApi(report.id, next);
      toast({ text: next === "known" ? "סומן בטיפול" : next === "solved" ? "סומן כטופל" : "הדיווח אושר" });
      await load("refresh");
    } catch {
      toast({ text: "העדכון נכשל. נסו שוב.", tone: "danger" });
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    setBusyId(deleting.id);
    try {
      await deleteReportAdminApi(deleting.id);
      toast({ text: "הדיווח נמחק" });
      if (openId === deleting.id) set({ id: null });
      setDeleting(null);
      await load("refresh");
    } catch {
      toast({ text: "המחיקה נכשלה. נסו שוב.", tone: "danger" });
    } finally {
      setBusyId(null);
    }
  };

  /* ---------- Hrefs (every figure is a filter, R13) ---------- */
  const hrefWith = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams?.toString() ?? "");
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) next.delete(key);
      else next.set(key, value);
    }
    next.delete("id");
    const query = next.toString();
    return query ? `/admin/reports?${query}` : "/admin/reports";
  };

  const hrefForReport = (id: string) => {
    const next = new URLSearchParams(searchParams?.toString() ?? "");
    next.set("id", id);
    return `/admin/reports?${next.toString()}`;
  };

  const periodText = period === "custom" ? `${shortDate(range.from)}–${shortDate(range.to)}` : PORTAL_PERIODS[period];
  const updatedText = data ? `עודכן ${time(new Date(data.at))}` : null;

  const figures: FigureItem[] = [
    {
      // One "open" figure (all types); open malfunctions are its sub-line, red when one is open more than an hour.
      key: "open",
      label: "פתוחים",
      // The sub-line sits inline (§3.1: the strip stays 56px; a second line made it 76).
      value: loading ? "—" : (
        <>
          {int(openAll)}
          {openMalfunctions.length ? <span className="ms-1.5 text-[12px] font-normal text-muted-foreground">· {int(openMalfunctions.length)} תקלות</span> : null}
        </>
      ),
      tone: longOpen ? "late" : openAll ? "due" : "neutral",
      // The figure toggles the inbox's open filter (the inbox header has the same switch).
      href: status === "open" && type === "all" ? `${hrefWith({ status: null })}#inbox` : `${hrefWith({ status: "open", type: null })}#inbox`,
      active: status === "open" && type === "all",
      title: longOpen ? "יש תקלה פתוחה יותר משעה" : undefined,
    },
    {
      key: "downtime",
      label: `השבתה · ${periodText} (ש:ד)`,
      value: loading || sessionsError ? "—" : hm(downtimeTotal),
      href: type === "scrap" ? hrefWith({ type: null }) + "#downtime" : "#downtime",
      title: "זמן עצירה במשמרות שנסגרו בתקופה",
    },
    {
      key: "scrap",
      label: `פסולים · ${periodText} (יח׳)`,
      value: loading || sessionsError ? "—" : (
        <>
          {int(scrap.scrap)}
          {scrap.pctOfOutput !== null ? <span className="ms-1.5 text-[12px] font-normal text-muted-foreground">· {pct(scrap.pctOfOutput)} מהתפוקה</span> : null}
        </>
      ),
      href: hrefWith({ type: "scrap", status: null }),
      active: type === "scrap",
      title: "סכום הפסולים במשמרות שנסגרו בתקופה: אותם מספרים שבדפי המשמרות",
    },
  ];

  /* ---------- Tables ---------- */
  const downtimeMax = Math.max(0, ...downtime.map((row) => row.minutes));
  const downtimeColumns: DataColumn<DowntimeRow>[] = [
    { key: "station", header: "תחנה", cell: (row) => <span className={row.other ? "text-muted-foreground" : undefined}>{row.station}</span>, exportValue: (row) => row.station },
    {
      key: "minutes",
      header: "השבתה (ש:ד)",
      numeric: true,
      width: 120,
      value: (row) => row.minutes,
      sum: true,
      formatTotal: (total) => hm(total),
      cell: (row) => <InCellBar value={row.minutes} max={downtimeMax}>{hm(row.minutes)}</InCellBar>,
      exportType: "hours",
      exportValue: (row) => Math.round((row.minutes / 60) * 100) / 100,
      exportLabel: "השבתה (שעות)",
    },
    { key: "sessions", header: "משמרות", numeric: true, width: 84, value: (row) => row.sessions, sum: true, cell: (row) => <Num value={row.sessions} />, exportType: "integer" },
  ];

  const paretoMax = Math.max(0, ...pareto.map((row) => row.count));
  const paretoColumns: DataColumn<ParetoRow>[] = [
    { key: "reason", header: "סיבה", cell: (row) => row.reason, exportValue: (row) => row.reason },
    { key: "count", header: "דיווחים", numeric: true, width: 96, value: (row) => row.count, sum: true, cell: (row) => <InCellBar value={row.count} max={paretoMax}>{int(row.count)}</InCellBar>, exportType: "integer" },
    { key: "share", header: "%", numeric: true, width: 64, cell: (row) => <Pct value={row.share} />, exportType: "percent", exportValue: (row) => row.share / 100 },
    { key: "cumulative", header: "% מצטבר", numeric: true, width: 84, hideBelow: "lg", cell: (row) => <Pct value={row.cumulative} />, exportType: "percent", exportValue: (row) => row.cumulative / 100 },
  ];

  const scrapGroupColumns = (by: "station" | "job"): DataColumn<ScrapGroupRow>[] => {
    const max = Math.max(0, ...(by === "station" ? scrapStations : scrapJobs).map((row) => row.scrap));
    return [
      {
        key: "label",
        header: by === "station" ? "תחנה" : "עבודה",
        cell: (row) => (row.other ? <span className="text-muted-foreground">{row.label}</span> : by === "job" && row.key !== "—" ? (
          <Link href={`/admin/jobs?job=${encodeURIComponent(row.label)}`} className="num text-primary hover:underline"><bdi>{row.label}</bdi></Link>
        ) : row.label),
        exportValue: (row) => row.label,
        exportType: by === "job" ? "id" : undefined,
      },
      {
        key: "scrap",
        header: "פסולים (יח׳)",
        numeric: true,
        width: 110,
        value: (row) => row.scrap,
        sum: true,
        cell: (row) => <InCellBar value={row.scrap} max={max}>{int(row.scrap)}</InCellBar>,
        exportType: "integer",
      },
      { key: "pct", header: "% מהתפוקה", numeric: true, width: 92, cell: (row) => (row.pctOfOutput === null ? "—" : <Pct value={row.pctOfOutput} />), exportType: "percent", exportValue: (row) => (row.pctOfOutput === null ? null : row.pctOfOutput / 100) },
      { key: "sessions", header: "משמרות", numeric: true, width: 76, hideBelow: "xl", value: (row) => row.sessions, sum: true, cell: (row) => <Num value={row.sessions} />, exportType: "integer" },
    ];
  };

  const inboxColumns: DataColumn<FloorReport>[] = [
    {
      key: "station",
      header: "תחנה",
      width: "18%",
      cell: (row) => row.stationName || <span className="text-ink-3">ללא תחנה</span>,
      exportValue: (row) => row.stationName || null,
    },
    { key: "type", header: "סוג", width: 72, cell: (row) => TYPE_LABELS[row.type], exportValue: (row) => TYPE_LABELS[row.type] },
    {
      key: "reason",
      header: "סיבה / תיאור",
      cell: (row) => (
        <span className="block truncate" title={row.description || undefined}>
          {row.reason || row.description || <span className="text-ink-3">ללא פירוט</span>}
          {row.reason && row.description ? <span className="text-muted-foreground"> · {row.description}</span> : null}
        </span>
      ),
      exportLabel: "סיבה",
      exportValue: (row) => row.reason || null,
    },
    {
      key: "opened",
      header: "נפתח",
      width: 118,
      cell: (row) => <time dateTime={row.createdAt} title={dateTime(row.createdAt)} className="num">{row.createdAt ? `${shortDate(row.createdAt)} ${time(row.createdAt)}` : "—"}</time>,
      exportType: "datetime",
      exportValue: (row) => (row.createdAt ? new Date(row.createdAt) : null),
    },
    {
      key: "status",
      header: "מצב",
      width: 116,
      cell: (row) => {
        const word = statusWord(row, now);
        return word ? <StatusMark text={word.text} tone={word.tone} /> : null;
      },
      exportValue: (row) => statusText(row),
    },
    { key: "worker", header: "עובד", width: "14%", hideBelow: "lg", cell: (row) => row.workerName || <span className="text-ink-3">—</span>, exportValue: (row) => row.workerName || null },
    {
      key: "action",
      header: <span className="sr-only">פעולה</span>,
      width: 140,
      noExport: true,
      align: "end",
      cell: (row) => {
        const action = nextAction(row);
        return (
          <span className="flex items-center justify-end gap-1" data-row-stop>
            {action ? (
              <Button type="button" variant="outline" size="sm" className="h-7 px-2.5 text-[12px]" disabled={busyId === row.id} onClick={() => void changeStatus(row, action.status)}>
                {action.label}
              </Button>
            ) : null}
            <RowMenu
              items={[
                { label: "פרטים", onSelect: () => set({ id: row.id }) },
                { label: "למשמרת", href: row.sessionId ? `/admin/session/${row.sessionId}` : undefined, hidden: !row.sessionId },
                { label: "מחיקת הדיווח…", danger: true, onSelect: () => setDeleting(row) },
              ]}
            />
          </span>
        );
      },
    },
  ];

  /* ---------- Excel (R8: what the table shows + summaries + פרטים) ---------- */
  const filterLabels: Record<string, string> = {};
  if (type !== "all") filterLabels["סוג"] = TYPE_TABS.find((t) => t.id === type)?.label ?? type;
  if (status === "open") filterLabels["מצב"] = "פתוחים בלבד";
  if (stationLabel) filterLabels["תחנה (רשימת הדיווחים)"] = stationLabel;
  const exportSheets = (): XlsxSheet[] => {
    const inboxSheet: XlsxSheet = {
      name: "פירוט",
      columns: [
        { key: "station", label: "תחנה" },
        { key: "type", label: "סוג" },
        { key: "reason", label: "סיבה" },
        { key: "description", label: "תיאור" },
        { key: "opened", label: "נפתח", type: "datetime" },
        { key: "status", label: "מצב" },
        { key: "changed", label: "עודכן", type: "datetime" },
        { key: "worker", label: "עובד" },
        { key: "workerCode", label: "קוד עובד", type: "id" },
      ],
      rows: inbox.map((row) => ({
        station: row.stationName || null,
        type: TYPE_LABELS[row.type],
        reason: row.reason || null,
        description: row.description || null,
        opened: row.createdAt ? new Date(row.createdAt) : null,
        status: statusText(row),
        changed: row.statusChangedAt ? new Date(row.statusChangedAt) : null,
        worker: row.workerName || null,
        workerCode: row.workerCode || null,
      })),
    };
    return [
      inboxSheet,
      {
        name: "השבתה לפי תחנה",
        columns: [
          { key: "station", label: "תחנה" },
          { key: "hours", label: "השבתה (שעות)", type: "hours", sum: true },
          { key: "sessions", label: "משמרות", type: "integer", sum: true },
        ],
        rows: downtimeByStation(sessions, 1000, { groupIdle: false }).map((row) => ({ station: row.station, hours: Math.round((row.minutes / 60) * 100) / 100, sessions: row.sessions })),
      },
      {
        name: "פסולים לפי סיבה",
        columns: [
          { key: "reason", label: "סיבה" },
          { key: "count", label: "דיווחים", type: "integer", sum: true },
          { key: "share", label: "%", type: "percent" },
          { key: "cumulative", label: "% מצטבר", type: "percent" },
        ],
        rows: scrapPareto(periodReports, 1000).map((row) => ({ reason: row.reason, count: row.count, share: row.share / 100, cumulative: row.cumulative / 100 })),
      },
      ...(["station", "job"] as const).map((by): XlsxSheet => ({
        name: by === "station" ? "פסולים לפי תחנה" : "פסולים לפי עבודה",
        columns: [
          { key: "label", label: by === "station" ? "תחנה" : "עבודה", ...(by === "job" ? { type: "id" as const } : {}) },
          { key: "scrap", label: "פסולים (יח׳)", type: "integer", sum: true },
          { key: "good", label: "תקינות (יח׳)", type: "integer", sum: true },
          { key: "pct", label: "% מהתפוקה", type: "percent" },
          { key: "sessions", label: "משמרות", type: "integer", sum: true },
        ],
        rows: scrapBy(sessions, by, 100_000).map((row) => ({ label: row.label, scrap: row.scrap, good: row.good, pct: row.pctOfOutput === null ? null : row.pctOfOutput / 100, sessions: row.sessions })),
      })),
    ];
  };

  const exportButton = (
    <ExportButton
      filename={xlsxFilename("דיווחי רצפה", { from: range.from, to: range.to })}
      sheets={exportSheets()}
      disabled={loading || Boolean(error)}
      details={{
        title: "דיווחי רצפה",
        range: `${date(range.from)}–${date(range.to)}`,
        filters: filterLabels,
        source: "דיווחי העובדים מהתחנות; השבתה ופסולים מהמשמרות שנסגרו בתקופה",
        caveats: [
          "דיווחים פתוחים מופיעים גם אם נפתחו לפני התקופה (עד 90 יום אחורה).",
          `סה״כ פסולים במשמרות התקופה: ${int(scrap.scrap)} יח׳ מתוך ${int(scrap.scrap + scrap.good)} (${scrap.pctOfOutput === null ? "—" : pct(scrap.pctOfOutput)}).`,
          "טבלת פסולים לפי סיבה סופרת דיווחי פסולים לפי הסיבה שנבחרה; הסכום ביחידות בא מכמויות המשמרות.",
          ...(data?.sessionsCapped ? [`נקראו ${int(SESSION_LIMIT)} המשמרות האחרונות בלבד.`] : []),
        ],
      }}
    />
  );

  /* ---------- Empty copy (§5.7: "nothing reported" vs "nothing open") ---------- */
  const lastClosedMalfunction = reports
    .filter((r) => r.type === "malfunction" && r.status === "solved" && r.statusChangedAt)
    .sort((a, b) => new Date(b.statusChangedAt ?? 0).getTime() - new Date(a.statusChangedAt ?? 0).getTime())[0];
  const anyInPeriod = byStation.some((r) => type === "all" || r.type === type);
  const emptyText = (() => {
    if (status === "open" && anyInPeriod) {
      if (type === "malfunction" || type === "all")
        return lastClosedMalfunction ? `אין תקלות פתוחות. אחרונה נסגרה ${shortDate(lastClosedMalfunction.statusChangedAt)}.` : "אין דיווחים פתוחים.";
      return "אין דיווחים שממתינים לאישור.";
    }
    const what = type === "all" ? "דיווחים" : type === "malfunction" ? "תקלות" : type === "general" ? "דיווחים כלליים" : "דיווחי פסולים";
    return `לא דווחו ${what} מאז ${date(range.from)}${stationLabel ? ` בתחנה ${stationLabel}` : ""}. הרצפה מדווחת דרך פוסטר ה-QR בכל תחנה.`;
  })();

  const paretoSection = (
    <Section
      compact
      title={
        <span title={!loading && !sessionsError ? `${int(scrap.scrap)} יח׳ פסולות במשמרות התקופה${scrap.pctOfOutput !== null ? ` · ${pct(scrap.pctOfOutput)} מהתפוקה` : ""}. הטבלה סופרת דיווחי פסולים לפי הסיבה שנבחרה.` : undefined}>
          פסולים לפי סיבה <span aria-hidden className="text-[12px] font-normal text-ink-3">ⓘ</span>
        </span>
      }
      refreshing={refreshing}>
      <DataTable
        density="compact"
        columns={paretoColumns}
        rows={pareto}
        rowKey={(row) => row.key}
        loading={loading}
        totals={{ label: "סה״כ" }}
        caption="פסולים לפי סיבה"
        empty={<EmptyLine text={scrap.scrap > 0 ? `נרשמו ${int(scrap.scrap)} יח׳ פסולות, אבל לא נשלחו דיווחי פסולים עם סיבה בתקופה.` : "לא דווחו פסולים בתקופה."} />}
        mobileRow={(row) => (
          <div className="min-w-0">
            <div className="flex items-baseline justify-between gap-3 text-[15px]">
              <span className="truncate">{row.reason}</span>
              <span className="num shrink-0">{int(row.count)}</span>
            </div>
            <div className="mt-0.5 text-[13px] text-muted-foreground"><span className="num">{pct(row.share)}</span> · מצטבר <span className="num">{pct(row.cumulative)}</span></div>
          </div>
        )}
      />
    </Section>
  );

  /** Scrap units by station / by job from the period's closed shifts (the figure's numbers, broken down). */
  const scrapSection = (by: "station" | "job") => {
    const rows = by === "station" ? scrapStations : scrapJobs;
    const title = by === "station" ? "פסולים לפי תחנה" : "פסולים לפי עבודה";
    const noReasons = by === "station" && type !== "scrap" && !pareto.length && scrap.scrap > 0;
    return (
      <Section
        compact
        id={by === "station" ? "scrap-station" : "scrap-job"}
        title={
          noReasons ? (
            <span title="לא נשלחו דיווחי פסולים עם סיבה בתקופה, ולכן הפילוח לפי תחנה, מכמויות המשמרות.">
              {title} <span aria-hidden className="text-[12px] font-normal text-ink-3">ⓘ</span>
            </span>
          ) : title
        }
        refreshing={refreshing}
        error={sessionsError ? "לא הצלחנו לטעון את המשמרות." : null}
        onRetry={() => void load("refresh")}>
        <DataTable
          density="compact"
          columns={scrapGroupColumns(by)}
          rows={rows}
          rowKey={(row) => row.key}
          loading={loading}
          totals={{ label: "סה״כ" }}
          caption={title}
          empty={<EmptyLine text={sessions.length ? "לא נרשמו פסולים במשמרות שנסגרו בתקופה." : "לא נסגרו משמרות בתקופה, ולכן אין נתוני פסולים."} />}
          mobileRow={(row) => (
            <div className="min-w-0">
              <div className="flex items-baseline justify-between gap-3 text-[15px]">
                <span className="truncate">{row.label}</span>
                <span className="num shrink-0">{int(row.scrap)} יח׳</span>
              </div>
              <div className="mt-0.5 text-[13px] text-muted-foreground">
                {row.pctOfOutput !== null ? <><span className="num">{pct(row.pctOfOutput)}</span> מהתפוקה · </> : null}<span className="num">{int(row.sessions)}</span> משמרות
              </div>
            </div>
          )}
        />
      </Section>
    );
  };

  if (hasAccess === false) return null;

  const contextLine = (
    <span>
      {periodText}
      {updatedText ? <> · <span className="num">{updatedText}</span></> : null}
    </span>
  );

  return (
    <AppPage variant="fluid" className="space-y-3 lg:space-y-2.5">
      <PageHeader
        title="דיווחי רצפה"
        context={contextLine}
        exportSlot={exportButton}
        overflow={[
          { label: "סיבות דיווח", onSelect: () => setReasonsOpen(true) },
          { label: "הדפסת פוסטרים לתחנות", href: "/admin/stations/posters" },
        ]}
        nudge={repeat > 0 ? (
          <AskChip
            variant="nudge"
            label={`${int(repeat)} תקלות חזרו השבוע באותה תחנה. להציג? ›`}
            prompt={`הצג טבלה של התקלות שחזרו בשבעת הימים האחרונים באותה תחנה ובאותה סיבה: תחנה, סיבה, מספר פעמים, זמן השבתה, תאריך אחרון.`}
            requires="get_production_table"
          />
        ) : null}
        screen={{
          screen: "reports",
          tab: type,
          filters: { ...filterLabels, "תקופה": periodText },
          counts: { open: openAll, openMalfunctions: openMalfunctions.length, repeat, scrapUnits: scrap.scrap, rows: inbox.length, exportRows: inbox.length + downtime.length + scrapStations.length + pareto.length },
        }}
      />

      {/* Type tabs and the period on one row when the page is wide enough (a container query, so the ✦ dock or a
          narrow window stacks them instead of cutting chips): saves the separate 44px toolbar, so the first analysis
          row and the inbox heading come up (§3.5 budget). The period sets every table below, the tabs the inbox type. */}
      <div className="[container-type:inline-size] lg:!mt-1">
      <div className="space-y-2 [@container_(min-width:740px)]:flex [@container_(min-width:740px)]:items-center [@container_(min-width:740px)]:justify-between [@container_(min-width:740px)]:gap-4 [@container_(min-width:740px)]:space-y-0 [@container_(min-width:740px)]:border-b">
        <Suspense fallback={<div className="h-10 border-b" />}>
          <PageTabs
            param="type"
            ariaLabel="סוג דיווח"
            className="[@container_(min-width:740px)]:shrink-0 [@container_(min-width:740px)]:border-b-0"
            tabs={TYPE_TABS.map((tab) => ({ id: tab.id, label: tab.label, count: tab.id === "all" ? ((typeCounts.malfunction + typeCounts.general + typeCounts.scrap) || null) : (typeCounts[tab.id] || null) }))}
          />
        </Suspense>
        <PeriodChips<PortalPeriod>
          value={period}
          presets={PORTAL_PERIOD_PRESETS}
          labels={PORTAL_PERIODS}
          from={customFrom}
          to={customTo}
          onChange={(change) => set({ period: change.period === "7d" ? null : change.period, from: change.from ?? null, to: change.to ?? null, id: null })}
          className="max-lg:w-[calc(100%+2rem)] lg:w-auto lg:flex-nowrap [@container_(min-width:740px)]:min-w-0"
        />
      </div>
      </div>

      {/* The strip's freshness is already in the context line (no second "עודכן"). */}
      <FigureStrip items={figures} loading={loading} ariaLabel="דיווחי רצפה במספרים" />

      {/* Phone: the inbox comes first (open items first), the analysis after it; ≥1024 keeps R1 order.
          The two analysis tables sit side by side from 768 (§6.9: 6 rows each), so the inbox starts above the fold at 1093. */}
      <div className="flex flex-col gap-4">
      <div className="order-2 grid gap-4 lg:order-1 md:grid-cols-2">
        {type === "scrap" ? (
          <>
            {scrapSection("station")}
            {scrapSection("job")}
          </>
        ) : (
          <>
            <Section compact id="downtime" title="השבתה לפי תחנה" refreshing={refreshing} error={sessionsError ? "לא הצלחנו לטעון את המשמרות." : null} onRetry={() => void load("refresh")}
              footnote={data?.sessionsCapped ? <p className="text-[12px] text-ink-3">נקראו {int(SESSION_LIMIT)} המשמרות האחרונות בלבד.</p> : null}>
              <DataTable
                density="compact"
                columns={downtimeColumns}
                rows={downtime}
                rowKey={(row) => row.key}
                loading={loading}
                totals={{ label: "סה״כ" }}
                caption="השבתה לפי תחנה"
                empty={<EmptyLine text={sessions.length ? "לא נרשמה השבתה במשמרות שנסגרו בתקופה." : "לא נסגרו משמרות בתקופה, ולכן אין נתוני השבתה."} />}
                mobileRow={(row) => (
                  <div className="min-w-0">
                    <div className="flex items-baseline justify-between gap-3 text-[15px]">
                      <span className="truncate">{row.station}</span>
                      <span className="num shrink-0">{hm(row.minutes)}</span>
                    </div>
                    <div className="mt-0.5 text-[13px] text-muted-foreground"><span className="num">{int(row.sessions)}</span> משמרות</div>
                  </div>
                )}
              />
            </Section>
            {/* Scrap by reason when workers sent reasons; otherwise the units by station, so the half is never empty. */}
            {pareto.length || loading ? paretoSection : scrapSection("station")}
          </>
        )}
      </div>
      {type === "scrap" && pareto.length ? <div className="order-3 grid gap-4 md:grid-cols-2">{paretoSection}</div> : null}

      <Section id="inbox" compact className="order-1 lg:order-2" title={status === "open" ? "דיווחים פתוחים" : "כל הדיווחים"} count={loading ? null : inbox.length} refreshing={refreshing}>
        {/* The inbox's own filters: open / all and the station (the analysis above ranks every station). */}
        <div className="flex flex-wrap items-center gap-2">
          <ScopeSwitch
            size="sm"
            ariaLabel="מצב"
            options={[{ value: "all", label: "הכל" }, { value: "open", label: "פתוחים" }]}
            value={status}
            onChange={(value) => set({ status: value === "open" ? "open" : null })}
          />
          <ToolbarSelect ariaLabel="תחנה" allLabel="כל התחנות" value={stationFilter} options={stationOptions} onChange={(value) => set({ station: value || null })} />
        </div>
        <DataTable
          density="compact"
          columns={inboxColumns}
          rows={inbox}
          rowKey={(row) => row.id}
          rowHref={(row) => hrefForReport(row.id)}
          selectedKey={openId}
          loading={loading}
          error={error}
          onRetry={() => void load("initial")}
          caption="דיווחי רצפה"
          screenContext={{ kind: "floor_reports", params: { type, status, from: range.from, to: range.to, station: stationFilter || null } }}
          empty={
            <EmptyLine
              text={emptyText}
              action={status === "open" ? null : <Link href="/admin/stations/posters" className="text-primary hover:underline">הדפסת פוסטרים</Link>}
            />
          }
          mobileRow={(row) => {
            const word = statusWord(row, now);
            return (
              <div className="min-w-0">
                <div className="flex items-baseline justify-between gap-3 text-[15px]">
                  <span className="min-w-0 truncate">{row.stationName || "ללא תחנה"} · {TYPE_LABELS[row.type]}</span>
                  {word ? <StatusMark text={word.text} tone={word.tone} /> : null}
                </div>
                <div className="mt-0.5 truncate text-[13px] text-muted-foreground">
                  {[row.reason || row.description || "ללא פירוט", row.workerName, row.createdAt ? `${shortDate(row.createdAt)} ${time(row.createdAt)}` : ""].filter(Boolean).join(" · ")}
                </div>
              </div>
            );
          }}
        />
      </Section>
      </div>

      <ReportDrawer
        report={selected}
        now={now}
        busy={selected ? busyId === selected.id : false}
        onClose={() => set({ id: null })}
        onStatus={(next) => selected && void changeStatus(selected, next)}
      />

      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(next) => !next && setDeleting(null)}
        title="למחוק את הדיווח?"
        description="הדיווח יימחק לגמרי, כולל התמונה. אם הטיפול הסתיים, עדיף לסמן אותו כטופל או מאושר והוא יישאר בהיסטוריה."
        confirmLabel="מחיקה"
        danger
        busy={Boolean(deleting && busyId === deleting.id)}
        onConfirm={handleDelete}
      />
      <ReasonsSheet open={reasonsOpen} onOpenChange={setReasonsOpen} />
    </AppPage>
  );
}

function ReportDrawer({ report, now, busy, onClose, onStatus }: {
  report: FloorReport | null;
  now: number;
  busy: boolean;
  onClose: () => void;
  onStatus: (status: ReportStatus) => void;
}) {
  if (!report) return <DetailDrawer open={false} onClose={onClose} title="" />;
  const word = statusWord(report, now);
  const action = nextAction(report);
  const minutes = openMinutes(report, now);
  return (
    <DetailDrawer
      open
      onClose={onClose}
      title={`${TYPE_LABELS[report.type]} · ${report.stationName || "ללא תחנה"}`}
      headline={report.reason || report.description || "ללא פירוט"}
      warning={word && word.tone === "late" ? word.text : null}
      facts={[
        { label: "תחנה", value: report.stationName },
        { label: "מצב", value: word ? word.text : statusText(report) },
        { label: "נפתח", value: report.createdAt ? dateTime(report.createdAt) : null },
        { label: "פתוחה (ש:ד)", value: minutes !== null && report.type === "malfunction" ? <Duration minutes={minutes} /> : null },
        { label: "עודכן", value: report.statusChangedAt ? dateTime(report.statusChangedAt) : null },
        { label: "עובד", value: report.workerName ? `${report.workerName}${report.workerCode ? ` · ${report.workerCode}` : ""}` : null },
        { label: "פריט", value: report.jobItemName || null },
      ]}
      actions={
        <>
          {action ? <Button type="button" disabled={busy} onClick={() => onStatus(action.status)}>{action.label}</Button> : null}
          {report.sessionId ? (
            <Button asChild variant="outline"><Link href={`/admin/session/${report.sessionId}`}>למשמרת</Link></Button>
          ) : null}
          <AskChip
            label="שאלו על זה"
            prompt={`תקלות ודיווחים בתחנה ${report.stationName || ""} ב-30 הימים האחרונים: כמה פעמים, אילו סיבות, וזמן השבתה. טבלה + אקסל.`}
            requires="get_production_table"
            scope={{ reportId: report.id, stationId: report.stationId }}
          />
        </>
      }
    >
      {report.description && report.reason ? (
        <section className="space-y-1">
          <h3 className="text-[12px] text-muted-foreground">תיאור העובד</h3>
          <p className="whitespace-pre-wrap text-[14px] leading-6">{report.description}</p>
        </section>
      ) : null}
      {report.adminNotes ? (
        <section className="space-y-1">
          <h3 className="text-[12px] text-muted-foreground">הערות</h3>
          <p className="whitespace-pre-wrap text-[14px] leading-6">{report.adminNotes}</p>
        </section>
      ) : null}
      {report.imageUrl ? (
        <a href={report.imageUrl} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={report.imageUrl} alt="תמונה מהדיווח" className="max-h-72 w-full object-contain" />
        </a>
      ) : null}
    </DetailDrawer>
  );
}
