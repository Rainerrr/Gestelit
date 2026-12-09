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
import type { ReportWithDetails } from "@/lib/types";

/**
 * get_production_table (admin spec §4.6): one closed, read-only tool over the Gestelit floor (never BINA writes).
 *  - jobs: open jobs with current/next station, x/y, good/target, last report, open malfunction, due state;
 *  - sessions: gross / net / setup / stoppage hours per shift, auto-closed flag, good/scrap;
 *  - floor_reports: malfunctions, general reports and scrap reports with station, reason, open minutes, downtime;
 *  - scrap: good/scrap totals from sessions grouped by station, reason-free (the same numbers as the session pages).
 * Rows go to the browser as a table (lib/ai/tables/registry.ts); the model sees a summary and a sample.
 */

export const PRODUCTION_VIEWS = ["jobs", "sessions", "floor_reports", "scrap"] as const;
export type ProductionView = (typeof PRODUCTION_VIEWS)[number];
const DAY = 86_400_000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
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
    if (args.only_late === true) rows = rows.filter((row) => row.days_late !== null);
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
  if (view === "sessions" || view === "scrap") {
    const sessions = await fetchRecentSessions({ since: span.since, until: span.until, limit: view === "scrap" ? 2000 : Math.max(limit, 50), jobNumber: view === "sessions" && /^\d+$/.test(search) ? search : undefined });
    let rows = sessions.map(sessionRow);
    if (station) rows = filterHebrew(rows, station, (row) => [String(row.station_name ?? "")]);
    if (search && !/^\d+$/.test(search)) rows = filterHebrew(rows, search, (row) => [String(row.worker_name ?? ""), String(row.station_name ?? "")]);
    const output = view === "scrap" ? scrapByStation(rows) : rows.slice(0, limit);
    return {
      name,
      data: sanitizeToolText({ view, range: { from: span.from, to: span.to }, rows: output, totalMatching: view === "scrap" ? output.length : rows.length, truncated: view === "sessions" && rows.length > output.length, definitions: { gross_hours: "session wall time", net_hours: "production machine-state time", closed_note: "נסגרה אוטומטית = closed by the system, not by the worker" } }),
      rowCount: output.length,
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
      "floor_reports = malfunctions, general and scrap reports with station, reason, status, open minutes and downtime minutes (report_type malfunction|general|scrap);",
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
        limit: { type: "integer", minimum: 1, maximum: 500 },
      },
      required: ["view"],
      additionalProperties: false,
    },
  },
  run: (args, context) => runProductionTable(args, { maxRows: context?.maxRows ?? 50 }),
};
