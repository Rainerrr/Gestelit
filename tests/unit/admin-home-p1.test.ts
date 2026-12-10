import { describe, expect, it } from "vitest";
import type { LiveJobProgress } from "@/lib/types";
import {
  addIsraelDays,
  changesSinceYesterday,
  currentStation,
  dailyCounts,
  daysLate,
  floorAdoption,
  floorSparks,
  newSinceYesterday,
  peopleFigures,
  productionFigures,
  purchasingFigures,
  routeSteps,
  salesFigures,
  salesSpark,
  sparkDays,
  sundayOf,
} from "@/app/admin/_components/home/today-data";
import { HttpError, isForbidden } from "@/app/admin/_components/home/use-source";
import type { AttendanceRow } from "@/app/admin/hr/attendance/_components/attendance-model";
import {
  elapsedDays,
  isClosedStatus,
  isDueSoon,
  parseWeekParam,
  parseWeeklyFilter,
  pctChange,
  peakDay,
  stationsFromSessions,
  weekFigures,
  weekNumber,
  weekStartOf,
} from "@/app/admin/_components/home/weekly-data";
import { alertAge, alertTab, areaLabel } from "@/app/alerts/_components/alerts-data";

const TODAY = "2026-12-10"; // Thursday

const step = (position: number, stationName: string, goodReported: number, extra: Partial<{ scrapReported: number; hasActiveSession: boolean }> = {}) => ({
  jobItemStepId: `s${position}`,
  stationId: `st${position}`,
  stationName,
  position,
  isTerminal: false,
  goodReported,
  scrapReported: extra.scrapReported ?? 0,
  hasActiveSession: extra.hasActiveSession ?? false,
});

const job = (id: string, due: string | null, planned: number, good: number, steps = [step(1, "הדפסה", 0)], active = 0): LiveJobProgress =>
  ({
    job: { id, job_number: id, customer_name: "לקוח", description: "מוצר", due_date: due },
    jobItems: [{ jobItem: {} as never, wipDistribution: steps, completedGood: good, completedScrap: 0, plannedQuantity: planned }],
    activeSessionCount: active,
    activeStationIds: [],
  }) as LiveJobProgress;

describe("היום: production figures", () => {
  const payload = {
    fetchedAt: "2026-12-10T08:00:00Z",
    jobs: [
      job("91018", "2026-12-05", 250, 120, [step(1, "הדפסה", 250), step(2, "כריכה", 120), step(3, "אריזה", 0)]),
      job("91019", "2026-12-09", 100, 0, undefined, 1),
      job("91020", TODAY, 100, 0),
      job("91021", "2026-12-20", 100, 100), // completed, no session: not in the queue
      job("91022", "2026-12-30", 0, 0, []), // needs setup
    ],
  };
  const figures = productionFigures(payload, TODAY);

  it("counts late, due today and open shifts from the same rows the queue shows", () => {
    expect(figures.late).toBe(2);
    expect(figures.dueToday).toBe(1);
    expect(figures.rows.map((row) => row.job.job_number)).toEqual(["91018", "91019", "91020", "91022"]);
    expect(figures.activeShifts).toBe(1);
    expect(figures.noShift).toBe(3);
  });

  it("names the most-late job and its current station", () => {
    expect(figures.topLate?.job.job_number).toBe("91018");
    expect(daysLate(figures.topLate?.job.due_date, TODAY)).toBe(5);
    expect(currentStation(figures.topLate!)).toBe("כריכה");
  });

  it("sorts the queue like עבודות: most days late first, even when a less-late job still needs setup", () => {
    const sorted = productionFigures({
      fetchedAt: "",
      jobs: [
        job("91101", "2026-12-07", 0, 0, []), // late 3 days, needs setup
        job("91103", "2026-12-09", 0, 0, []), // late 1 day, needs setup
        job("91011", "2026-12-04", 100, 0), // late 6 days
        job("91018", "2026-12-04", 100, 0), // late 6 days
        job("91200", null, 100, 0), // no date: last
        job("91020", TODAY, 100, 0),
        job("91023", "2026-12-11", 100, 0),
      ],
    }, TODAY);
    expect(sorted.rows.map((row) => row.job.job_number)).toEqual(["91011", "91018", "91101", "91103", "91020", "91023", "91200"]);
    expect(sorted.topLate?.job.job_number).toBe("91011");
  });

  it("builds the route track: done, current, pending", () => {
    expect(routeSteps(figures.rows[0]).map((s) => s.state)).toEqual(["done", "current", "pending"]);
    expect(routeSteps({ jobItems: [] })).toEqual([]);
  });
});

describe("היום: other rows", () => {
  it("sales: a missing quotes source leaves the stale figure unknown, not 0", () => {
    expect(salesFigures({ totals: { activities: 7, overdue_follow_ups: 21 } }, null)).toEqual({ overdueFollowUps: 21, reportsToday: 7, staleQuotes: null, topStale: null });
    const withQuotes = salesFigures({ totals: {} }, { stale: [{ customer_name: "לוי דפוס", days_waiting: 4 }, { customer_name: "כהן", days_waiting: 9 }] });
    expect(withQuotes.staleQuotes).toBe(2);
    expect(withQuotes.topStale).toEqual({ customer: "כהן", days: 9 });
    expect(withQuotes.overdueFollowUps).toBeNull();
  });

  it("purchasing: unmeasured or unsynced grains show as unknown", () => {
    const grain = (rows: number | null, unit: { status: string; missing?: number; total?: number }, status = "synced") => ({ grains: [{ grain: "supplier_invoice_line", rows, status, missing: { unit } }] });
    expect(purchasingFigures(grain(23, { status: "measured", missing: 2, total: 23 }), grain(900, { status: "measured", missing: 4, total: 900 }))).toEqual({ linesThisWeek: 23, missingUnit: 4 });
    expect(purchasingFigures(grain(null, { status: "not_mapped" }, "not_synced"), grain(900, { status: "not_mapped" }))).toEqual({ linesThisWeek: null, missingUnit: null });
  });

  it("people: counts this week's worker-days the way the attendance board's לבדיקה filter does", () => {
    const day = (work_date: string, extra: Partial<AttendanceRow> = {}): AttendanceRow => ({
      worker_id: `w-${work_date}-${extra.status ?? "ok"}`, work_date, worker_name: "עובד", worker_code: "1", department: null,
      clock_in_at: `${work_date}T05:00:00Z`, clock_out_at: `${work_date}T13:00:00Z`, gross_source: "app", gross_seconds: 8 * 3600,
      app_clock_in_at: null, session_count: 1, station_seconds: 7 * 3600, production_seconds: 6 * 3600, setup_seconds: 0,
      stoppage_seconds: 0, idle_seconds: 0, first_session_at: null, first_production_at: null, first_production_delay_seconds: null,
      good_units: 0, scrap_units: 0, deviation_pct: null, status: "ok", notified_at: null, ...extra,
    });
    const rows = [
      day("2026-12-08", { status: "alert", deviation_pct: 60 }), // this week (from Sunday 6.12): flagged
      day("2026-12-09", { status: "watch" }), // flagged too ("לבדיקה"), not only alert
      day("2026-12-09", { gross_seconds: 13 * 3600 }), // over 12h: flagged
      day("2026-12-07"), // normal
      day("2026-12-03", { status: "alert", deviation_pct: 70 }), // last week: in the spark, not in the figure
    ];
    const now = new Date("2026-12-10T12:00:00Z");
    const result = peopleFigures({ range: { from: "2026-11-27", to: TODAY }, rows }, null, TODAY, now);
    expect(result.week).toBe("2026-12-06");
    expect(result.toCheck).toBe(3);
    expect(result.newComplaints).toBeNull();
    expect(result.flaggedPerDay?.slice(-8)).toEqual([1, 0, 0, 0, 0, 1, 2, 0]);
    expect(peopleFigures(null, { complaints: [] }, TODAY).toCheck).toBeNull();
    expect(sundayOf("2026-12-06")).toBe("2026-12-06");
    expect(sundayOf("2026-12-12")).toBe("2026-12-06");
  });

  it("floor: adoption counts active floor workers only", () => {
    const result = floorAdoption(
      { sessions: [{ endedAt: "2026-12-03T10:00:00Z" }] },
      { workers: [{ worker: { is_active: true, role: "worker" }, sessionCount: 3 }, { worker: { is_active: true, role: "worker" }, sessionCount: 0 }, { worker: { is_active: false }, sessionCount: 9 }, { worker: { is_active: true, role: "admin" }, sessionCount: 1 }] },
    );
    expect(result).toEqual({ lastShift: "2026-12-03T10:00:00Z", reporting: 1, workers: 2 });
  });
});

describe("היום: 14-day sparks", () => {
  it("counts per Israel day, oldest first, ending today", () => {
    expect(sparkDays(TODAY)).toHaveLength(14);
    expect(sparkDays(TODAY)[0]).toBe("2026-11-27");
    expect(sparkDays(TODAY)[13]).toBe(TODAY);
    const counts = dailyCounts([TODAY, TODAY, "2026-12-09", "2026-11-01", null], TODAY);
    expect(counts.slice(-2)).toEqual([1, 2]);
    expect(counts.reduce<number>((sum, value) => sum + (value ?? 0), 0)).toBe(3);
  });

  it("a capped source leaves the days it did not reach as gaps, not zeros", () => {
    const feed = { rows: [{ event_at: "2026-12-10T08:00:00Z" }, { event_at: "2026-12-08T08:00:00Z" }], count: 500 };
    const spark = salesSpark(feed, TODAY)!;
    expect(spark.slice(-3)).toEqual([1, 0, 1]);
    expect(spark[0]).toBeNull();
    expect(salesSpark({ rows: feed.rows, count: 2 }, TODAY)![0]).toBe(0);
    expect(salesSpark(null, TODAY)).toBeNull();
  });

  it("floor: shifts and distinct reporting workers per day", () => {
    const sparks = floorSparks({ sessions: [
      { startedAt: "2026-12-10T06:00:00Z", workerId: "a" },
      { startedAt: "2026-12-10T09:00:00Z", workerId: "a" },
      { startedAt: "2026-12-10T10:00:00Z", workerId: "b" },
    ] }, TODAY);
    expect(sparks.shiftsPerDay?.at(-1)).toBe(3);
    expect(sparks.workersPerDay?.at(-1)).toBe(2);
    expect(floorSparks(null, TODAY)).toEqual({ shiftsPerDay: null, workersPerDay: null });
  });

  it("a 401/403 source is 'not for this role' (no row, no poll); other failures are retryable", () => {
    expect(isForbidden(new HttpError(403))).toBe(true);
    expect(isForbidden(new HttpError(401))).toBe(true);
    expect(isForbidden(new HttpError(500))).toBe(false);
    expect(isForbidden(new Error("network"))).toBe(false);
  });
});

describe("היום: מה השתנה מאתמול", () => {
  it("lists at most 5 deterministic, linked lines", () => {
    const production = productionFigures({ fetchedAt: "", jobs: [job("91019", "2026-12-09", 100, 0), job("91030", "2026-12-01", 100, 0)] }, TODAY);
    const lines = changesSinceYesterday({
      today: TODAY,
      incoming: [
        { bina_id: "1", work_order_id: 1, customer_name: null, title: null, received_at: "2026-12-10T06:00:00Z" },
        { bina_id: "2", work_order_id: 2, customer_name: null, title: null, received_at: "2026-12-09T06:00:00Z" },
        { bina_id: "3", work_order_id: 3, customer_name: null, title: null, received_at: "2026-12-01T06:00:00Z" },
      ],
      production,
      malfunctionsSince: 1,
      complaints: [{ created_at: "2026-12-10T05:00:00Z" }],
      syncLateHours: 3,
    });
    expect(lines.map((line) => line.key)).toEqual(["pka", "late", "malfunction", "complaint", "sync"]);
    expect(lines[0].text).toBe("2 פק״עות חדשות מ-BINA ממתינות לשחרור");
    expect(lines[1]).toMatchObject({ text: "91019 עברה למצב איחור", href: "/admin/jobs?job=91019" });
    expect(changesSinceYesterday({ today: TODAY })).toEqual([]);
  });

  it("date helpers stay on Israel days", () => {
    expect(addIsraelDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(newSinceYesterday([{ bina_id: "x", work_order_id: 1, customer_name: null, title: null, received_at: null }], TODAY)).toEqual([]);
  });
});

describe("השבוע", () => {
  it("weeks run Sunday to Saturday; the URL can't pick a future week", () => {
    expect(weekStartOf(TODAY)).toBe("2026-12-06");
    expect(parseWeekParam(null, TODAY)).toBe("2026-12-06");
    expect(parseWeekParam("2026-11-30", TODAY)).toBe("2026-11-29");
    expect(parseWeekParam("2027-01-03", TODAY)).toBe("2026-12-06");
    expect(parseWeekParam("2026-02-30", TODAY)).toBe("2026-12-06");
    expect(elapsedDays("2026-12-06", TODAY)).toBe(5);
    expect(elapsedDays("2026-11-29", TODAY)).toBe(7);
    expect(weekNumber("2026-12-06")).toBe(50);
  });

  it("compares the same number of days of both weeks", () => {
    const snap = {
      start: "2026-11-29",
      orders: [
        { id: 1, customer: "א", title: "", received: "2026-11-29", due: null, quantity: 1, status: "", syncedAt: "" },
        { id: 2, customer: "א", title: "", received: "2026-12-01", due: null, quantity: 1, status: "", syncedAt: "" },
        { id: 3, customer: "ב", title: "", received: "2026-12-04", due: null, quantity: 1, status: "", syncedAt: "" },
      ],
      purchases: [{ id: "p", type: "goods_receipt", document: "1", supplier: "גטר", workOrder: null, date: "2026-12-04", syncedAt: "" }],
    };
    expect(weekFigures(snap, 5)).toEqual({ orders: 2, customers: 1, purchases: 0, suppliers: 0 });
    expect(weekFigures(snap, 7)).toEqual({ orders: 3, customers: 2, purchases: 1, suppliers: 1 });
    expect(pctChange(13, 9)).toBe(44);
    expect(pctChange(3, 0)).toBeNull();
  });

  it("filters, statuses and the peak day", () => {
    expect(isDueSoon({ due: "2026-12-17" }, TODAY)).toBe(true);
    expect(isDueSoon({ due: "2026-12-18" }, TODAY)).toBe(false);
    expect(isDueSoon({ due: null }, TODAY)).toBe(false);
    expect(parseWeeklyFilter("due_soon")).toBe("due_soon");
    expect(parseWeeklyFilter("x")).toBe("all");
    expect(isClosedStatus("17 . נשלח")).toBe(true);
    expect(isClosedStatus("בייצור")).toBe(false);
    expect(peakDay([{ date: "a", orders: 1 }, { date: "b", orders: 5 }, { date: "c", orders: 5 }])).toEqual({ date: "b", orders: 5 });
    expect(peakDay([{ date: "a", orders: 0 }])).toBeNull();
  });

  it("stations from finished shifts: totals, scrap share, downtime in minutes", () => {
    const rows = stationsFromSessions([
      { id: "1", stationName: "כריכה", jobNumber: "1", totalGood: 90, totalScrap: 10, stoppageTimeSeconds: 600 },
      { id: "2", stationName: "כריכה", jobNumber: "2", totalGood: 10, totalScrap: 0, stoppageTimeSeconds: 0 },
      { id: "3", stationName: "הדפסה", jobNumber: "1", totalGood: 0, totalScrap: 0, stoppageTimeSeconds: 90 },
    ]);
    expect(rows[0]).toEqual({ station: "כריכה", shifts: 2, jobs: 2, good: 100, scrap: 10, scrapPct: (10 / 110) * 100, downtimeMin: 10 });
    expect(rows[1]).toMatchObject({ station: "הדפסה", scrapPct: null, downtimeMin: 2 });
  });
});

describe("התראות", () => {
  it("maps areas to tabs and formats the open age", () => {
    expect(alertTab("production")).toBe("production");
    expect(alertTab("sync")).toBeNull();
    expect(areaLabel("sync")).toBe("סנכרון");
    const now = new Date("2026-12-10T12:00:00Z");
    expect(alertAge("2026-12-10T11:20:00Z", now)).toBe("40 דק׳");
    expect(alertAge("2026-12-10T09:00:00Z", now)).toBe("3 שע׳");
    expect(alertAge("2026-12-07T12:00:00Z", now)).toBe("3 ימים");
    expect(alertAge(null, now)).toBeNull();
  });
});
