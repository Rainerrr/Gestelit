import { createServiceSupabase } from "@/lib/supabase/client";
import { fetchHourlyRates } from "@/lib/data/attendance";
import { compareToRated, costJobLabor } from "@/lib/labor/labor-math";

type Range = { from: string; to: string };

type MartJobLaborRow = {
  work_date: string;
  job_id: string;
  job_number: string;
  customer_name: string | null;
  is_test_job: boolean;
  station_id: string | null;
  station_name: string | null;
  rated_units_per_hour: number | string | null;
  worker_id: string;
  worker_name: string;
  worker_code: string;
  session_count: number;
  total_seconds: number;
  production_seconds: number;
  setup_seconds: number;
  stoppage_seconds: number;
  good_units: number;
  scrap_units: number;
};

type ReasonRow = {
  work_date: string;
  worker_id: string;
  station_id: string | null;
  job_id: string | null;
  machine_state: "setup" | "stoppage";
  status_definition_id: string;
  status_label: string;
  event_count: number;
  seconds: number;
};

export type RankedReason = {
  label: string;
  machineState: "setup" | "stoppage";
  seconds: number;
  eventCount: number;
};

async function fetchJobLaborRows(range: Range): Promise<MartJobLaborRow[]> {
  const { data, error } = await createServiceSupabase()
    .from("mart_job_labor")
    .select(
      "work_date,job_id,job_number,customer_name,is_test_job,station_id,station_name,rated_units_per_hour,worker_id,worker_name,worker_code,session_count,total_seconds,production_seconds,setup_seconds,stoppage_seconds,good_units,scrap_units",
    )
    .gte("work_date", range.from)
    .lte("work_date", range.to)
    .eq("is_test_job", false)
    .limit(5000);
  if (error) throw new Error("JOB_LABOR_UNAVAILABLE");
  return (data ?? []) as MartJobLaborRow[];
}

async function fetchReasonRows(range: Range): Promise<ReasonRow[]> {
  const { data, error } = await createServiceSupabase()
    .from("mart_labor_reasons")
    .select("work_date,worker_id,station_id,job_id,machine_state,status_definition_id,status_label,event_count,seconds")
    .gte("work_date", range.from)
    .lte("work_date", range.to)
    .limit(5000);
  if (error) throw new Error("LABOR_REASONS_UNAVAILABLE");
  return (data ?? []) as ReasonRow[];
}

export const rankReasons = (rows: ReasonRow[], limit = 5): RankedReason[] => {
  const map = new Map<string, RankedReason>();
  for (const row of rows) {
    const key = `${row.machine_state}|${row.status_label}`;
    const current = map.get(key) ?? { label: row.status_label, machineState: row.machine_state, seconds: 0, eventCount: 0 };
    current.seconds += row.seconds;
    current.eventCount += row.event_count;
    map.set(key, current);
  }
  return Array.from(map.values())
    .filter((r) => r.seconds > 0)
    .sort((a, b) => b.seconds - a.seconds)
    .slice(0, limit);
};

export type JobLaborSummary = {
  jobId: string;
  jobNumber: string;
  customerName: string | null;
  workerCount: number;
  sessionCount: number;
  totalSeconds: number;
  productionSeconds: number;
  setupSeconds: number;
  stoppageSeconds: number;
  goodUnits: number;
  scrapUnits: number;
  /** Present only for callers allowed to see HR data. */
  cost?: { amount: number; costedSeconds: number; uncostedSeconds: number };
  lines: {
    workerName: string;
    workerCode: string;
    stationName: string | null;
    totalSeconds: number;
    productionSeconds: number;
    setupSeconds: number;
    stoppageSeconds: number;
    goodUnits: number;
  }[];
  reasons: RankedReason[];
};

/** "עלות פק״ע": hours per PKA (sum of its session time), split by machine state; cost only with HR access. */
export async function fetchJobLabor(range: Range, options: { includeCost: boolean }): Promise<JobLaborSummary[]> {
  const [rows, reasons] = await Promise.all([fetchJobLaborRows(range), fetchReasonRows(range)]);
  const rates = options.includeCost
    ? await fetchHourlyRates(Array.from(new Set(rows.map((r) => r.worker_id))))
    : [];
  const costs = options.includeCost
    ? costJobLabor(
        rows.map((r) => ({
          workDate: r.work_date,
          jobId: r.job_id,
          workerId: r.worker_id,
          totalSeconds: r.total_seconds,
          productionSeconds: r.production_seconds,
        })),
        rates,
      )
    : null;

  const jobs = new Map<string, JobLaborSummary & { workers: Set<string> }>();
  for (const row of rows) {
    const job =
      jobs.get(row.job_id) ??
      {
        jobId: row.job_id,
        jobNumber: row.job_number,
        customerName: row.customer_name,
        workerCount: 0,
        sessionCount: 0,
        totalSeconds: 0,
        productionSeconds: 0,
        setupSeconds: 0,
        stoppageSeconds: 0,
        goodUnits: 0,
        scrapUnits: 0,
        lines: [],
        reasons: [],
        workers: new Set<string>(),
      };
    job.workers.add(row.worker_id);
    job.sessionCount += row.session_count;
    job.totalSeconds += row.total_seconds;
    job.productionSeconds += row.production_seconds;
    job.setupSeconds += row.setup_seconds;
    job.stoppageSeconds += row.stoppage_seconds;
    job.goodUnits += row.good_units;
    job.scrapUnits += row.scrap_units;
    const line = job.lines.find((l) => l.workerCode === row.worker_code && l.stationName === row.station_name);
    if (line) {
      line.totalSeconds += row.total_seconds;
      line.productionSeconds += row.production_seconds;
      line.setupSeconds += row.setup_seconds;
      line.stoppageSeconds += row.stoppage_seconds;
      line.goodUnits += row.good_units;
    } else {
      job.lines.push({
        workerName: row.worker_name,
        workerCode: row.worker_code,
        stationName: row.station_name,
        totalSeconds: row.total_seconds,
        productionSeconds: row.production_seconds,
        setupSeconds: row.setup_seconds,
        stoppageSeconds: row.stoppage_seconds,
        goodUnits: row.good_units,
      });
    }
    jobs.set(row.job_id, job);
  }

  return Array.from(jobs.values())
    .map(({ workers, ...job }) => {
      const cost = costs?.get(job.jobId);
      return {
        ...job,
        workerCount: workers.size,
        lines: job.lines.sort((a, b) => b.totalSeconds - a.totalSeconds),
        reasons: rankReasons(reasons.filter((r) => r.job_id === job.jobId), 3),
        ...(cost ? { cost: { amount: cost.cost, costedSeconds: cost.costedSeconds, uncostedSeconds: cost.uncostedSeconds } } : {}),
      };
    })
    .sort((a, b) => b.totalSeconds - a.totalSeconds);
}

export type WorkerComparisonRow = {
  workerId: string;
  workerName: string;
  workerCode: string;
  stationId: string | null;
  stationName: string | null;
  ratedUnitsPerHour: number | null;
  productionSeconds: number;
  setupSeconds: number;
  stoppageSeconds: number;
  goodUnits: number;
  unitsPerHour: number | null;
  pctOfRated: number | null;
  isLow: boolean;
  reasons: RankedReason[];
};

/** "השוואת עובדים": output per production hour vs the station's rated speed (not a global threshold). */
export async function fetchWorkerComparison(range: Range, lowOutputPct: number) {
  const [rows, reasons] = await Promise.all([fetchJobLaborRows(range), fetchReasonRows(range)]);
  const groups = new Map<string, WorkerComparisonRow>();
  for (const row of rows) {
    const key = `${row.worker_id}|${row.station_id ?? ""}`;
    const rated = row.rated_units_per_hour === null ? null : Number(row.rated_units_per_hour);
    const current =
      groups.get(key) ??
      {
        workerId: row.worker_id,
        workerName: row.worker_name,
        workerCode: row.worker_code,
        stationId: row.station_id,
        stationName: row.station_name,
        ratedUnitsPerHour: rated,
        productionSeconds: 0,
        setupSeconds: 0,
        stoppageSeconds: 0,
        goodUnits: 0,
        unitsPerHour: null,
        pctOfRated: null,
        isLow: false,
        reasons: [],
      };
    current.productionSeconds += row.production_seconds;
    current.setupSeconds += row.setup_seconds;
    current.stoppageSeconds += row.stoppage_seconds;
    current.goodUnits += row.good_units;
    groups.set(key, current);
  }
  const result = Array.from(groups.values()).map((g) => {
    const comparison = compareToRated({
      goodUnits: g.goodUnits,
      productionSeconds: g.productionSeconds,
      ratedUnitsPerHour: g.ratedUnitsPerHour,
      lowOutputPct,
    });
    return {
      ...g,
      ...comparison,
      reasons: rankReasons(
        reasons.filter((r) => r.worker_id === g.workerId && (r.station_id ?? "") === (g.stationId ?? "")),
        3,
      ),
    };
  });
  result.sort((a, b) =>
    (a.stationName ?? "").localeCompare(b.stationName ?? "", "he") || (b.pctOfRated ?? -1) - (a.pctOfRated ?? -1),
  );
  return { rows: result, reasons: rankReasons(reasons, 8) };
}
