import type { AiToolExtension } from "@/lib/ai/tools/registry";
import type { AiToolResult } from "@/lib/ai/tools/bina-tools";
import { fetchWorkerDays } from "@/lib/data/attendance-reconciliation";
import { fetchHrSettings } from "@/lib/data/attendance";
import { fetchJobLabor, fetchWorkerComparison } from "@/lib/data/labor-report";
import { computeDeviationPct, classifyDeviation } from "@/lib/labor/labor-math";
import { canAccessHrRole } from "@/lib/auth/hr-access";
import { israelDate } from "@/lib/manufacturing/overview";
import { logAiSecurityEvent } from "@/lib/ai/audit";
import { sanitizeToolText } from "@/lib/ai/safety";
import { exceptionOf } from "@/app/admin/hr/attendance/_components/attendance-model";

/**
 * get_labour_table (admin spec §4.6): HR-sensitive, ADMIN ONLY (checked here as well as by the role tool set),
 * every call audited in ai_security_events. Never reads employee complaints.
 *  - worker_day: net/gross hours per worker per day, deviation vs the floor, open shifts marked "במשמרת";
 *  - job_cost: labour hours and cost per PKA (job) with the hours split by machine state;
 *  - worker_rated: output per production hour vs the station's rated speed, under-80% flagged.
 */
export const LABOUR_VIEWS = ["worker_day", "job_cost", "worker_rated"] as const;
type LabourView = (typeof LABOUR_VIEWS)[number];
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY = 86_400_000;
const WORKER_DAY_SOURCES = ["labor_worker_days", "attendance"];
const JOB_LABOUR_SOURCES = ["mart_job_labor", "hourly_rates"];
/** Output vs standard reads station time and units only (no pay rates). */
const WORKER_RATED_SOURCES = ["mart_job_labor"];
/** Below this share of the standard the page says "בדוק יחידות" (units were probably not reported), not "slow". */
const CHECK_UNITS_PCT = 5;
const hours = (seconds: number | null | undefined) => (typeof seconds === "number" && Number.isFinite(seconds) ? Math.round((seconds / 3600) * 100) / 100 : null);

export async function runLabourTable(args: Record<string, unknown>, context: { role?: string; identity?: string; maxRows: number; now?: Date }): Promise<AiToolResult> {
  const name = "get_labour_table";
  if (!canAccessHrRole(context.role as Parameters<typeof canAccessHrRole>[0])) return { name, data: { error: "HR_FORBIDDEN", hint: "Labour data is restricted to משאבי אנוש screens." }, rowCount: 0, sources: [] };
  const now = context.now ?? new Date();
  const view: LabourView = (LABOUR_VIEWS as readonly string[]).includes(String(args.view)) ? (args.view as LabourView) : "worker_day";
  const from = typeof args.from === "string" && ISO_DAY.test(args.from) ? args.from : israelDate(new Date(now.getTime() - 7 * DAY));
  const to = typeof args.to === "string" && ISO_DAY.test(args.to) ? args.to : israelDate(now);
  const search = typeof args.search === "string" ? args.search.trim().slice(0, 60) : "";
  const limit = Math.max(1, Math.min(Math.floor(Number(args.limit) || context.maxRows), context.maxRows));
  await logAiSecurityEvent({ eventType: "hr_labour_read", severity: "info", details: { view, from, to, actor: context.identity ?? null } });

  let rows: Array<Record<string, string | number | null>> = [];
  if (view === "worker_day") {
    const [days, settings] = await Promise.all([fetchWorkerDays({ from, to }), fetchHrSettings()]);
    rows = days.map((day) => {
      const deviation = computeDeviationPct(day.gross_seconds, day.station_seconds);
      const status = classifyDeviation(deviation, settings);
      // The attendance page's own exception rule (נוכחות ושעות), so the AI flags exactly the days the page flags.
      const exception = exceptionOf({ ...day, deviation_pct: deviation, status, notified_at: null }, israelDate(now), now);
      return {
        work_date: day.work_date,
        worker_name: day.worker_name,
        worker_code: day.worker_code,
        clock_in_at: day.clock_in_at,
        clock_out_at: day.clock_out_at,
        gross_hours: hours(day.gross_seconds),
        // Net = time worked at stations (setup + production + stoppage): the page's definition, not production only.
        net_hours: hours(day.station_seconds),
        setup_hours: hours(day.setup_seconds),
        stoppage_hours: hours(day.stoppage_seconds),
        deviation_hours: day.gross_seconds !== null ? hours(day.gross_seconds - day.station_seconds) : null,
        // Exceptions only (R4), worded as on the page: במשמרת, חסרה יציאה, מעל 12 שעות, לבדיקה (incl. net over gross),
        // חריגה N%, חסרה כניסה.
        flag: exception ? exception.text : null,
      };
    });
  } else if (view === "job_cost") {
    const jobs = await fetchJobLabor({ from, to }, { includeCost: true });
    rows = jobs.map((job) => ({
      job_number: job.jobNumber,
      customer_name: job.customerName,
      workers: job.workerCount,
      sessions: job.sessionCount,
      gross_hours: hours(job.totalSeconds),
      production_hours: hours(job.productionSeconds),
      setup_hours: hours(job.setupSeconds),
      stoppage_hours: hours(job.stoppageSeconds),
      good: job.goodUnits,
      scrap: job.scrapUnits,
      labour_cost: job.cost ? Math.round(job.cost.amount * 100) / 100 : null,
      uncosted_hours: job.cost ? hours(job.cost.uncostedSeconds) : null,
    }));
  } else {
    const settings = await fetchHrSettings();
    const lowPct = settings.lowOutputPct;
    const comparison = await fetchWorkerComparison({ from, to }, lowPct);
    rows = comparison.rows.map((row) => ({
      worker_name: row.workerName,
      worker_code: row.workerCode,
      station_name: row.stationName,
      production_hours: hours(row.productionSeconds),
      good: row.goodUnits,
      units_per_hour: row.unitsPerHour === null ? null : Math.round(row.unitsPerHour * 10) / 10,
      rated_units_per_hour: row.ratedUnitsPerHour,
      // A fraction with one decimal of a percent (5.8% stays 5.8%, as the page shows it).
      pct_of_rated: row.pctOfRated === null ? null : Math.round(row.pctOfRated * 10) / 1000,
      // Same order as the page: under 5% is a units question first, then under the standard.
      flag: row.pctOfRated === null ? null : row.pctOfRated < CHECK_UNITS_PCT ? "בדוק יחידות" : row.pctOfRated < lowPct ? `מתחת ל-${lowPct}% מהתקן` : null,
    }));
  }
  if (search) rows = rows.filter((row) => [row.worker_name, row.job_number, row.customer_name].some((value) => typeof value === "string" && value.includes(search)));
  const selected = rows.slice(0, limit);
  return {
    name,
    data: sanitizeToolText({ view, range: { from, to }, rows: selected, totalMatching: rows.length, truncated: rows.length > selected.length, restricted: "HR data (admin only). Never combine with complaint content." }),
    rowCount: selected.length,
    sources: view === "worker_day" ? WORKER_DAY_SOURCES : view === "worker_rated" ? WORKER_RATED_SOURCES : JOB_LABOUR_SOURCES,
    freshness: now.toISOString(),
  };
}

export const labourTableTool: AiToolExtension = {
  definition: {
    type: "function",
    name: "get_labour_table",
    description: [
      "ADMIN ONLY, restricted HR data (audited). Read labour as a table with an Excel file for the user. Views:",
      "worker_day = per worker per day: clock in/out, gross hours and net hours (net = time at stations: setup + production + stoppage), setup/stoppage, deviation, flags as on the attendance page (במשמרת, חסרה יציאה, מעל 12 שעות, לבדיקה, חריגה N%, חסרה כניסה);",
      "job_cost = per PKA (job): workers, sessions, gross/production/setup/stoppage hours, good/scrap, labour cost in ILS;",
      "worker_rated = output per production hour vs the station's rated speed: under 5% flagged בדוק יחידות (units probably not reported), else under the low-output threshold (default 80%) flagged.",
      "Dates YYYY-MM-DD; default the last 7 days. Never reads or mentions employee complaints.",
    ].join(" "),
    parameters: {
      type: "object",
      properties: {
        view: { type: "string", enum: [...LABOUR_VIEWS] },
        from: { type: "string", description: "YYYY-MM-DD" },
        to: { type: "string", description: "YYYY-MM-DD" },
        search: { type: "string", description: "Worker name or job number" },
        limit: { type: "integer", minimum: 1, maximum: 500 },
      },
      required: ["view"],
      additionalProperties: false,
    },
  },
  run: (args, context) => runLabourTable(args, { role: context?.role, identity: context?.identity, maxRows: context?.maxRows ?? 50 }),
};
