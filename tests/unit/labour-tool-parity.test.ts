import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * hr-people round-2: the ✦ labour table says what the pages say.
 *  - worker_day: net = time at stations (setup + production + stoppage), the attendance page's definition; the flag
 *    is flagged as on the page and says why ("נטו מעל ברוטו", "סטייה 38%"), as the week grid's לבדיקה column does.
 *  - worker_rated: under 5% is "בדוק יחידות" (the page's word), the threshold comes from the HR settings, and the
 *    percent keeps one decimal (5.8%, not 6%). Its sources are labour, not attendance.
 */
const mocks = vi.hoisted(() => ({
  fetchWorkerDays: vi.fn(),
  fetchHrSettings: vi.fn(),
  fetchWorkerComparison: vi.fn(),
  logAiSecurityEvent: vi.fn(),
}));

vi.mock("@/lib/data/attendance-reconciliation", () => ({ fetchWorkerDays: mocks.fetchWorkerDays }));
vi.mock("@/lib/data/attendance", () => ({ fetchHrSettings: mocks.fetchHrSettings }));
vi.mock("@/lib/data/labor-report", () => ({ fetchWorkerComparison: mocks.fetchWorkerComparison, fetchJobLabor: vi.fn() }));
vi.mock("@/lib/ai/audit", () => ({ logAiSecurityEvent: mocks.logAiSecurityEvent }));

import { runLabourTable } from "@/lib/ai/tools/labour-tools";

const day = {
  worker_id: "w1", work_date: "2026-12-08", worker_name: "אליה בן דוד", worker_code: "9001", department: null,
  clock_in_at: "2026-12-08T13:59:00Z", clock_out_at: "2026-12-08T17:28:00Z", gross_source: "app" as const,
  gross_seconds: 3 * 3600 + 29 * 60, app_clock_in_at: "2026-12-08T13:59:00Z", session_count: 2,
  station_seconds: 4 * 3600 + 50 * 60, production_seconds: 3 * 3600, setup_seconds: 3600, stoppage_seconds: 50 * 60,
  idle_seconds: null, first_session_at: null, first_production_at: null, first_production_delay_seconds: null, good_units: 10, scrap_units: 0,
};
const comparisonRow = (name: string, pctOfRated: number | null) => ({
  workerId: name, workerName: name, workerCode: "1", stationId: "s", stationName: "למינציה", ratedUnitsPerHour: 1500,
  productionSeconds: 3600, setupSeconds: 0, stoppageSeconds: 0, goodUnits: 10, unitsPerHour: 10, pctOfRated, isLow: pctOfRated !== null && pctOfRated < 80, reasons: [],
});
const ctx = { role: "admin", maxRows: 50, now: new Date("2026-12-10T10:00:00Z") };

describe("get_labour_table matches the HR pages", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.fetchHrSettings.mockResolvedValue({ ignorePct: 10, alertPct: 50, lowOutputPct: 80, updatedAt: null });
  });

  it("worker_day: net is station time and a net-over-gross day is flagged like the page", async () => {
    mocks.fetchWorkerDays.mockResolvedValue([day]);
    const result = await runLabourTable({ view: "worker_day", from: "2026-12-06", to: "2026-12-12" }, ctx);
    const row = (result.data as { rows: Record<string, unknown>[] }).rows[0];
    expect(row.net_hours).toBe(4.83);
    expect(row.gross_hours).toBe(3.48);
    // Flagged like the page (it counts in flaggedCount), worded as the week grid's לבדיקה column says why.
    expect(row.flag).toBe("נטו מעל ברוטו");
    expect((result.data as { flaggedCount: number }).flaggedCount).toBe(1);
    expect(row.weekday).toMatch(/^[א-ש]׳ \d+\.12$/);
    expect(result.sources).toEqual(["labor_worker_days", "attendance"]);
  });

  it("worker_rated: 'בדוק יחידות' under 5%, one decimal kept, labour sources", async () => {
    mocks.fetchWorkerComparison.mockResolvedValue({ rows: [comparisonRow("a", 1.9), comparisonRow("b", 5.8), comparisonRow("c", 90), comparisonRow("d", null)], reasons: [] });
    const result = await runLabourTable({ view: "worker_rated", from: "2026-12-01", to: "2026-12-10" }, ctx);
    const rows = (result.data as { rows: Record<string, unknown>[] }).rows;
    expect(rows.map((row) => row.flag)).toEqual(["בדוק יחידות", "מתחת ל-80% מהתקן", null, null]);
    expect(rows[1].pct_of_rated).toBe(0.058);
    expect(mocks.fetchWorkerComparison).toHaveBeenCalledWith({ from: "2026-12-01", to: "2026-12-10" }, 80);
    expect(result.sources).toEqual(["mart_job_labor"]);
  });
});
