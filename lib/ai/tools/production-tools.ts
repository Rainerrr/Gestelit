import type { AiToolExtension } from "@/lib/ai/tools/registry";
import type { AiToolResult } from "@/lib/ai/tools/bina-tools";
import { fetchActiveJobsWithProgress, fetchRecentSessions } from "@/lib/data/admin-dashboard";
import {
  flattenStationReports,
  getArchivedMalfunctionReports,
  getGeneralReports,
  getMalfunctionReportsGroupedByStation,
  getReasonLabel,
  getScrapReportsGroupedByStation,
} from "@/lib/data/reports";
import { buildOverview, israelDate } from "@/lib/manufacturing/overview";
import { filterHebrew } from "@/lib/search/hebrew";
import { sanitizeToolText } from "@/lib/ai/safety";
import { hm } from "@/lib/format/display";
import type { ReportWithDetails } from "@/lib/types";

/**
 * get_production_table (admin spec §4.6): one closed, read-only tool over the Gestelit floor (never BINA writes).
 *  - jobs: open jobs with current/next station, x/y, good/target, last report, open malfunction, due state;
 *  - sessions: gross / net / setup / stoppage hours per shift, auto-closed flag, good/scrap;
 *  - floor_reports: malfunctions, general reports and scrap reports with station, reason, open minutes, downtime;
 *    with `downtime_by_station: true` instead the stoppage hours per station from the closed shifts of the period
 *    (the /admin/reports "השבתה לפי תחנה" table: session stoppage time, not malfunction reports);
 *  - scrap: good/scrap totals from sessions grouped by station, reason-free (the same numbers as the session pages);
 *  - job_time: gross vs net (production) time per job from the shifts in the period (§6.6, P6).
 * Rows go to the browser as a table (lib/ai/tables/registry.ts); the model sees a summary and a sample.
 */

export const PRODUCTION_VIEWS = ["jobs", "sessions", "job_time", "floor_reports", "scrap"] as const;
export type ProductionView = (typeof PRODUCTION_VIEWS)[number];
const DAY = 86_400_000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DOWNTIME_VIEW = "downtime_by_station";
const hours = (seconds: number | null | undefined) => (typeof seconds === "number" && Number.isFinite(seconds) ? Math.round((seconds / 3600) * 100) / 100 : null);

function range(args: Record<string, unknown>, now: Date, defaultDays: number) {
  const from = typeof args.from === "string" && ISO_DAY.test(args.from) ? args.from : israelDate(new Date(now.getTime() - defaultDays * DAY));
  const to = typeof args.to === "string" && ISO_DAY.test(args.to) ? args.to : israelDate(now);
  return { from, to, since: new Date(`${from}T00:00:00+02:00`), until: new Date(`${to}T23:59:59+02:00`) };
}

const text = (args: Record<string, unknown>, key: string) => (typeof args[key] === "string" ? (args[key] as string).trim().slice(0, 80) : "");

type JobRow = Record<string, string | number | boolean | null>;

export function jobRows(overview: ReturnType<typeof buildOverview>, today: string): JobRow[] {
  return overview.rows.map((row) => {
    // The first product's route decides the current station: the first step not yet at target.
    const item = row.jobItems[0];
    const steps = [...(item?.wipDistribution ?? [])].sort((a, b) => a.position - b.position);
    const target = item?.plannedQuantity ?? 0;
    const currentIndex = steps.findIndex((step) => step.hasActiveSession) >= 0
      ? steps.findIndex((step) => step.hasActiveSession)
      : steps.findIndex((step) => target <= 0 || step.goodReported + step.scrapReported < target);
    const current = currentIndex >= 0 ? steps[currentIndex] : null;
    const next = currentIndex >= 0 ? steps[currentIndex + 1] ?? null : null;
    const due = row.job.due_date?.slice(0, 10) ?? null;
    const daysLate = row.overdue && due ? Math.round((Date.parse(today) - Date.parse(due)) / DAY) : null;
    return {
      job_number: row.job.job_number,
      customer_name: row.job.customer_name ?? null,
      due_date: due,
      due_state: row.overdue ? `באיחור ${daysLate ?? ""} ימ׳`.replace("  ", " ") : row.dueToday ? "היום" : row.needsSetup ? "חסרה הגדרה" : null,
      days_late: daysLate,
      current_station: current?.stationName ?? null,
      route_position: current && steps.length ? `${currentIndex + 1}/${steps.length}` : null,
      next_station: next?.stationName ?? null,
      good: row.good,
      planned: row.planned || null,
      scrap: row.scrap,
      completion_percent: row.planned > 0 ? row.percent / 100 : null,
      active_sessions: row.activeSessionCount,
    };
  });
}

export function sessionRow(session: Awaited<ReturnType<typeof fetchRecentSessions>>[number]): JobRow {
  const scrapPct = session.totalGood + session.totalScrap > 0 ? session.totalScrap / (session.totalGood + session.totalScrap) : null;
  return {
    started_at: session.startedAt,
    ended_at: session.endedAt,
    job_number: session.jobNumber,
    station_name: session.stationName,
    worker_name: session.workerName,
    gross_hours: hours(session.durationSeconds),
    net_hours: hours(session.productionTimeSeconds),
    setup_hours: hours(session.setupTimeSeconds),
    stoppage_hours: hours(session.stoppageTimeSeconds),
    good: session.totalGood,
    scrap: session.totalScrap,
    scrap_pct: scrapPct === null ? null : Math.round(scrapPct * 1000) / 1000,
    // R4: normal closes are not rendered; a system force-close is "נסגרה אוטומטית", never "הושלמה".
    closed_note: session.forcedClosedAt ? "נסגרה אוטומטית" : null,
  };
}

const TYPE_LABEL: Record<string, string> = { malfunction: "תקלה", general: "כללי", scrap: "פסולים" };
const STATUS_LABEL: Record<string, string> = { open: "פתוחה", known: "ידועה", solved: "טופלה", new: "ממתין לאישור", approved: "אושר" };

export function reportRow(report: ReportWithDetails, now: Date): JobRow {
  const created = report.created_at ? Date.parse(report.created_at) : NaN;
  const openMinutes = report.type === "malfunction" && report.status !== "solved" && Number.isFinite(created) ? Math.round((now.getTime() - created) / 60_000) : null;
  const event = report.status_event;
  const downtime = event?.started_at ? Math.round(((event.ended_at ? Date.parse(event.ended_at) : now.getTime()) - Date.parse(event.started_at)) / 60_000) : null;
  const stationReasons = report.station?.station_reasons;
  const reason = report.report_reason?.label_he ?? (report.station_reason_id ? getReasonLabel(stationReasons, report.station_reason_id) : null);
  return {
    created_at: report.created_at ?? null,
    report_type: TYPE_LABEL[report.type] ?? report.type,
    station_name: report.station?.name ?? null,
    reason: reason || null,
    report_status: STATUS_LABEL[report.status] ?? report.status,
    open_minutes: openMinutes,
    downtime_minutes: Number.isFinite(downtime) ? downtime : null,
    reporter: report.reporter?.full_name ?? null,
    job_number: (report.session as { job?: { job_number?: string } | null } | null | undefined)?.job?.job_number ?? null,
    description: report.description ? report.description.slice(0, 200) : null,
  };
}

export function scrapByStation(rows: JobRow[]): JobRow[] {
  const groups = new Map<string, { station_name: string; sessions: number; good: number; scrap: number }>();
  for (const row of rows) {
    const key = String(row.station_name ?? "—");
    const group = groups.get(key) ?? { station_name: key, sessions: 0, good: 0, scrap: 0 };
    group.sessions += 1;
    group.good += Number(row.good ?? 0);
    group.scrap += Number(row.scrap ?? 0);
    groups.set(key, group);
  }
  return [...groups.values()]
    .map((group) => ({ ...group, scrap_pct: group.good + group.scrap > 0 ? Math.round((group.scrap / (group.good + group.scrap)) * 1000) / 1000 : null }))
    .sort((a, b) => b.scrap - a.scrap);
}

/**
 * Stoppage (downtime) per station from the period's closed shifts: the same sum as the /admin/reports
 * "השבתה לפי תחנה" table (sessions.stoppageTimeSeconds), most first. Stations whose shifts never stopped are kept
 * (0), so the shift count is the period's.
 */
export function downtimeByStationRows(sessions: Array<{ stationName: string | null; stoppageTimeSeconds: number | null }>): JobRow[] {
  const groups = new Map<string, { station_name: string; sessions: number; seconds: number }>();
  for (const session of sessions) {
    const key = session.stationName || "—";
    const group = groups.get(key) ?? { station_name: key, sessions: 0, seconds: 0 };
    group.sessions += 1;
    group.seconds += session.stoppageTimeSeconds ?? 0;
    groups.set(key, group);
  }
  return [...groups.values()]
    .sort((a, b) => b.seconds - a.seconds || a.station_name.localeCompare(b.station_name, "he"))
    .map((group) => ({ station_name: group.station_name, stoppage_hours: hours(group.seconds), sessions: group.sessions }));
}

/** Gross vs net per job (§6.6): the shifts of the period summed per job, net share of gross, newest work first. */
export function jobTimeRows(rows: JobRow[]): JobRow[] {
  const groups = new Map<string, { job_number: string; stations: Set<string>; sessions: number; gross: number; net: number; setup: number; stoppage: number; good: number; scrap: number; last: string }>();
  for (const row of rows) {
    const job = row.job_number === null || row.job_number === undefined || row.job_number === "" ? null : String(row.job_number);
    if (!job) continue;
    const group = groups.get(job) ?? { job_number: job, stations: new Set<string>(), sessions: 0, gross: 0, net: 0, setup: 0, stoppage: 0, good: 0, scrap: 0, last: "" };
    group.sessions += 1;
    if (row.station_name) group.stations.add(String(row.station_name));
    group.gross += Number(row.gross_hours ?? 0);
    group.net += Number(row.net_hours ?? 0);
    group.setup += Number(row.setup_hours ?? 0);
    group.stoppage += Number(row.stoppage_hours ?? 0);
    group.good += Number(row.good ?? 0);
    group.scrap += Number(row.scrap ?? 0);
    if (String(row.started_at ?? "") > group.last) group.last = String(row.started_at ?? "");
    groups.set(job, group);
  }
  const r2 = (value: number) => Math.round(value * 100) / 100;
  return [...groups.values()]
    .sort((a, b) => b.last.localeCompare(a.last))
    .map((group) => ({
      job_number: group.job_number,
      station_list: [...group.stations].join(", ") || null,
      sessions: group.sessions,
      gross_hours: r2(group.gross),
      net_hours: r2(group.net),
      setup_hours: r2(group.setup),
      stoppage_hours: r2(group.stoppage),
      net_share: group.gross > 0 ? Math.round((group.net / group.gross) * 1000) / 1000 : null,
      good: group.good,
      scrap: group.scrap,
      last_report_at: group.last || null,
    }));
}

export async function runProductionTable(args: Record<string, unknown>, options: { maxRows: number; now?: Date }): Promise<AiToolResult> {
  const now = options.now ?? new Date();
  const view = (PRODUCTION_VIEWS as readonly string[]).includes(String(args.view)) ? (args.view as ProductionView) : "jobs";
  const search = text(args, "search");
  const station = text(args, "station");
  const limit = Math.max(1, Math.min(Math.floor(Number(args.limit) || options.maxRows), options.maxRows));
  const name = "get_production_table";

  if (view === "jobs") {
    const today = israelDate(now);
    const all = jobRows(buildOverview(await fetchActiveJobsWithProgress({ includeWaiting: true }), today), today);
    let rows = filterHebrew(all, search, (row) => [String(row.job_number ?? ""), String(row.customer_name ?? "")]);
    if (station) rows = filterHebrew(rows, station, (row) => [String(row.current_station ?? "")]);
    // The latest first (the floor board's urgency order): a late list reads "3 days, 1 day, 6 days" otherwise.
    if (args.only_late === true) rows = rows.filter((row) => row.days_late !== null).sort((a, b) => Number(b.days_late ?? 0) - Number(a.days_late ?? 0));
    const selected = rows.slice(0, limit);
    return {
      name,
      data: sanitizeToolText({ view, rows: selected, totalMatching: rows.length, truncated: rows.length > selected.length, observedAt: now.toISOString(), scope: "Saved Gestelit jobs that are open or have an active session; demo/test jobs excluded. The current station is the first route step with an active session, else the first below target (first product's route)." }),
      rowCount: selected.length,
      sources: ["jobs", "job_items", "job_item_steps", "wip_balances", "sessions"],
      freshness: now.toISOString(),
    };
  }

  const span = range(args, now, 30);
  if (view === "sessions" || view === "scrap" || view === "job_time") {
    const sessions = await fetchRecentSessions({ since: span.since, until: span.until, limit: view === "sessions" ? Math.max(limit, 50) : 2000, jobNumber: view !== "scrap" && /^\d+$/.test(search) ? search : undefined });
    let rows = sessions.map(sessionRow);
    if (station) rows = filterHebrew(rows, station, (row) => [String(row.station_name ?? "")]);
    if (search && !/^\d+$/.test(search)) rows = filterHebrew(rows, search, (row) => [String(row.worker_name ?? ""), String(row.station_name ?? "")]);
    const grouped = view === "scrap" ? scrapByStation(rows) : view === "job_time" ? jobTimeRows(rows) : null;
    const output = grouped ? grouped.slice(0, view === "job_time" ? limit : grouped.length) : rows.slice(0, limit);
    return {
      name,
      data: sanitizeToolText({ view, range: { from: span.from, to: span.to }, rows: output, totalMatching: grouped ? grouped.length : rows.length, truncated: (grouped ?? rows).length > output.length, definitions: { gross_hours: "session wall time", net_hours: "production machine-state time", closed_note: "נסגרה אוטומטית = closed by the system, not by the worker" } }),
      rowCount: output.length,
      sources: ["sessions", "status_events"],
      freshness: now.toISOString(),
    };
  }

  if (args.downtime_by_station === true) {
    const sessions = await fetchRecentSessions({ since: span.since, until: span.until, limit: 2000 });
    const filtered = station ? sessions.filter((session) => filterHebrew([session], station, (item) => [item.stationName ?? ""]).length > 0) : sessions;
    const rows = downtimeByStationRows(filtered);
    return {
      name,
      // The screen writes durations as h:mm ("5:25"), never decimal hours: hand the model the exact strings to quote.
      data: sanitizeToolText({
        // The view name is not a cited source (sources below are the shifts and their statuses).
        view: DOWNTIME_VIEW,
        range: { from: span.from, to: span.to },
        rows,
        totalMatching: rows.length,
        truncated: false,
        closedSessions: filtered.length,
        total_stoppage_hm: hm(Math.round(filtered.reduce((sum, session) => sum + (session.stoppageTimeSeconds ?? 0), 0) / 60)),
        stoppage_hm_by_station: Object.fromEntries(rows.map((row) => [String(row.station_name), hm(Math.round(filtered.filter((session) => (session.stationName || "—") === row.station_name).reduce((sum, session) => sum + (session.stoppageTimeSeconds ?? 0), 0) / 60))])),
        definitions: {
          stoppage_hours: "time in a stoppage machine state during closed shifts; the table shows it as h:mm",
          prose_format: "In the answer write every duration as h:mm exactly as total_stoppage_hm / stoppage_hm_by_station give it (e.g. 'סה״כ 5:25 ש׳'), never as decimal hours like 5.41",
          source: "the same sum as the 'השבתה לפי תחנה' table on /admin/reports; malfunction reports are not needed",
        },
      }),
      rowCount: rows.length,
      sources: ["sessions", "status_events"],
      freshness: now.toISOString(),
    };
  }

  const options2 = { since: span.since, until: span.until, limit: 500 };
  const [open, solved, scrap, general] = await Promise.all([
    getMalfunctionReportsGroupedByStation(options2),
    getArchivedMalfunctionReports(options2),
    getScrapReportsGroupedByStation(options2),
    getGeneralReports(options2),
  ]);
  const type = text(args, "report_type");
  let rows = [...flattenStationReports([...open, ...solved, ...scrap]), ...general]
    .filter((report) => !type || report.type === type)
    .sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")))
    .map((report) => reportRow(report, now));
  if (station) rows = filterHebrew(rows, station, (row) => [String(row.station_name ?? "")]);
  const selected = rows.slice(0, limit);
  return {
    name,
    data: sanitizeToolText({ view, range: { from: span.from, to: span.to }, rows: selected, totalMatching: rows.length, truncated: rows.length > selected.length, interpretation: "Reports cover what workers reported; nothing reported is not proof nothing happened. open_minutes is red over 60 for an open malfunction." }),
    rowCount: selected.length,
    sources: ["reports", "status_events", "stations"],
    freshness: now.toISOString(),
  };
}

export const productionTableTool: AiToolExtension = {
  definition: {
    type: "function",
    name: "get_production_table",
    description: [
      "Read Gestelit FLOOR data (not BINA) as a table with an Excel file for the user. Views:",
      "jobs = open jobs with due state (באיחור N ימ׳ / היום / חסרה הגדרה), current and next station, route position x/y, good vs target, scrap, active sessions (use only_late for late jobs);",
      "sessions = shifts in the period with gross/net/setup/stoppage hours, good/scrap and the auto-closed flag (search = job number or worker);",
      "job_time = gross vs net (production) hours PER JOB over the shifts in the period, with setup, stoppage, net share and good/scrap (use it for ברוטו מול נטו לפי עבודה);",
      "floor_reports = malfunctions, general and scrap reports with station, reason, status, open minutes and downtime minutes (report_type malfunction|general|scrap);",
      "floor_reports with downtime_by_station=true = DOWNTIME (stoppage hours) PER STATION from the closed shifts of the period, the same numbers as the 'השבתה לפי תחנה' table on the floor-reports screen (use it for זמן השבתה לפי תחנה, even when no malfunction was reported);",
      "scrap = good/scrap totals per station from sessions (the same numbers as the session pages).",
      "Dates YYYY-MM-DD; default last 30 days. The user sees the rows; describe the conclusion, never list rows.",
    ].join(" "),
    parameters: {
      type: "object",
      properties: {
        view: { type: "string", enum: [...PRODUCTION_VIEWS] },
        from: { type: "string", description: "YYYY-MM-DD" },
        to: { type: "string", description: "YYYY-MM-DD" },
        search: { type: "string", description: "Job number, customer or worker" },
        station: { type: "string", description: "Station name" },
        report_type: { type: "string", enum: ["malfunction", "general", "scrap"] },
        only_late: { type: "boolean" },
        downtime_by_station: { type: "boolean", description: "With view floor_reports: stoppage hours per station from closed shifts instead of report rows" },
        limit: { type: "integer", minimum: 1, maximum: 500 },
      },
      required: ["view"],
      additionalProperties: false,
    },
  },
  run: (args, context) => runProductionTable(args, { maxRows: context?.maxRows ?? 50 }),
};
