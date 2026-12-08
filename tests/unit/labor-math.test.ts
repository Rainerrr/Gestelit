import { describe, expect, it } from "vitest";
import {
  classifyDeviation,
  compareToRated,
  computeDeviationPct,
  computeWorkerDay,
  costJobLabor,
  formatMinutesHe,
  parseLaborRange,
  pickRate,
  validateThresholds,
  type StatusSpan,
} from "@/lib/labor/labor-math";
import { buildReconciliation, rowsToNotify, type WorkerDayRow } from "@/lib/labor/reconciliation";
import { minimumGoodPerHour, calculateSessionFlags } from "@/lib/utils/session-flags";
import { canAccessHr } from "@/lib/auth/hr-access";

// 10 Dec 2026 is winter time in Israel (UTC+2): 07:00 local = 05:00Z.
const at = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return new Date(Date.UTC(2026, 11, 10, h - 2, m)).toISOString();
};

/** The meeting example: arrived 7:00, machine on 7:04, finished 8:27 (same fixture as tests/sql/labor-marts.sql). */
const meetingDay = () => {
  const session = { id: "s1", startedAt: at("07:02"), endedAt: at("08:27"), lastSeenAt: at("08:27") };
  const events: StatusSpan[] = [
    { sessionId: "s1", startedAt: at("07:02"), endedAt: at("07:04"), machineState: "stoppage" },
    { sessionId: "s1", startedAt: at("07:04"), endedAt: at("07:50"), machineState: "production", goodUnits: 500 },
    { sessionId: "s1", startedAt: at("07:50"), endedAt: at("08:05"), machineState: "setup" },
    { sessionId: "s1", startedAt: at("08:05"), endedAt: at("08:12"), machineState: "stoppage" },
    { sessionId: "s1", startedAt: at("08:12"), endedAt: null, machineState: "production", goodUnits: 200 },
  ];
  return { session, events };
};

describe("computeWorkerDay — 7:00 / 7:04 / 8:27", () => {
  it("matches the hand calculation for gross, net, setup and the 4 minute delay", () => {
    const { session, events } = meetingDay();
    const day = computeWorkerDay({
      attendance: [{ source: "app", clockInAt: at("07:00"), clockOutAt: null }],
      sessions: [session],
      events,
    });
    expect(day.grossSource).toBe("app");
    expect(day.clockOutAt).toBe(at("08:27"));
    expect(day.grossSeconds).toBe(87 * 60);
    expect(day.stationSeconds).toBe(85 * 60);
    expect(day.productionSeconds).toBe(61 * 60);
    expect(day.setupSeconds).toBe(15 * 60);
    expect(day.stoppageSeconds).toBe(9 * 60);
    expect(day.idleSeconds).toBe(2 * 60);
    expect(day.firstProductionAt).toBe(at("07:04"));
    expect(day.firstProductionDelaySeconds).toBe(4 * 60);
    expect(day.goodUnits).toBe(700);
    expect(formatMinutesHe(day.grossSeconds)).toBe("1 שע׳ 27 דק׳");
    expect(formatMinutesHe(day.firstProductionDelaySeconds)).toBe("4 דק׳");
  });

  it("prefers an external punch (Connecteam over CSV) for gross and the delay", () => {
    const { session, events } = meetingDay();
    const day = computeWorkerDay({
      attendance: [
        { source: "app", clockInAt: at("07:00"), clockOutAt: null },
        { source: "csv", clockInAt: at("06:30"), clockOutAt: at("09:00") },
        { source: "connecteam", clockInAt: at("06:50"), clockOutAt: at("08:40") },
      ],
      sessions: [session],
      events,
    });
    expect(day.grossSource).toBe("connecteam");
    expect(day.grossSeconds).toBe(110 * 60);
    expect(day.firstProductionDelaySeconds).toBe(14 * 60);
  });

  it("sums split punches and leaves gross unknown while a punch is open", () => {
    const closed = computeWorkerDay({
      attendance: [
        { source: "csv", clockInAt: at("07:00"), clockOutAt: at("10:00") },
        { source: "csv", clockInAt: at("10:30"), clockOutAt: at("12:00") },
      ],
      sessions: [],
      events: [],
    });
    expect(closed.grossSeconds).toBe(270 * 60);
    const open = computeWorkerDay({
      attendance: [{ source: "csv", clockInAt: at("07:00"), clockOutAt: null }],
      sessions: [],
      events: [],
    });
    expect(open.grossSeconds).toBeNull();
    expect(open.idleSeconds).toBeNull();
  });

  it("clips status time to the session and has no gross without a clock-in", () => {
    const day = computeWorkerDay({
      attendance: [],
      sessions: [{ id: "s1", startedAt: at("07:00"), endedAt: at("08:00"), lastSeenAt: at("08:00") }],
      events: [{ sessionId: "s1", startedAt: at("06:50"), endedAt: at("09:00"), machineState: "production" }],
    });
    expect(day.productionSeconds).toBe(60 * 60);
    expect(day.grossSeconds).toBeNull();
    expect(day.firstProductionDelaySeconds).toBeNull();
  });
});

describe("reconciliation thresholds (C6)", () => {
  const thresholds = { ignorePct: 10, alertPct: 50 };

  it("computes deviation as the share of gross not spent in a station", () => {
    expect(computeDeviationPct(9 * 3600, 6.5 * 3600)).toBe(27.78); // Hila's 7-16 vs 8:30-15
    expect(computeDeviationPct(87 * 60, 85 * 60)).toBe(2.3);
    expect(computeDeviationPct(null, 100)).toBeNull();
    expect(computeDeviationPct(0, 0)).toBeNull();
    expect(computeDeviationPct(3600, 7200)).toBe(0);
  });

  it("ignores up to 10%, flags above it, alerts from 50%", () => {
    expect(classifyDeviation(5, thresholds)).toBe("ok");
    expect(classifyDeviation(10, thresholds)).toBe("ok");
    expect(classifyDeviation(10.01, thresholds)).toBe("watch");
    expect(classifyDeviation(49.99, thresholds)).toBe("watch");
    expect(classifyDeviation(50, thresholds)).toBe("alert");
    expect(classifyDeviation(null, thresholds)).toBe("no_clock");
  });

  it("follows changed thresholds instead of constants", () => {
    expect(classifyDeviation(30, { ignorePct: 10, alertPct: 25 })).toBe("alert");
    expect(classifyDeviation(30, { ignorePct: 35, alertPct: 60 })).toBe("ok");
  });

  it("validates threshold input", () => {
    expect(validateThresholds({ ignorePct: 10, alertPct: 50 })).toEqual({ ok: true, value: { ignorePct: 10, alertPct: 50 } });
    expect(validateThresholds({ ignorePct: 60, alertPct: 50 })).toEqual({ ok: false, error: "IGNORE_ABOVE_ALERT" });
    expect(validateThresholds({ ignorePct: -1, alertPct: 50 }).ok).toBe(false);
    expect(validateThresholds({ ignorePct: "x", alertPct: 50 }).ok).toBe(false);
    expect(validateThresholds({ ignorePct: 10, alertPct: 50, lowOutputPct: 0 }).ok).toBe(false);
  });

  const day = (workerId: string, date: string, gross: number | null, station: number): WorkerDayRow => ({
    worker_id: workerId, work_date: date, worker_name: workerId, worker_code: workerId, department: null,
    clock_in_at: null, clock_out_at: null, gross_source: gross === null ? null : "csv", gross_seconds: gross,
    app_clock_in_at: null, session_count: 1, station_seconds: station, production_seconds: station,
    setup_seconds: 0, stoppage_seconds: 0, idle_seconds: null, first_session_at: null, first_production_at: null,
    first_production_delay_seconds: null, good_units: 0, scrap_units: 0,
  });

  it("raises an alert for a seeded 50% deviation and not for a 10% one, once per finished day", () => {
    const rows = buildReconciliation(
      [
        day("w50", "2026-12-09", 8 * 3600, 4 * 3600),
        day("w10", "2026-12-09", 10 * 3600, 9 * 3600),
        day("today", "2026-12-10", 8 * 3600, 0),
        day("done", "2026-12-08", 8 * 3600, 0),
      ],
      thresholds,
    );
    expect(rows.map((r) => [r.worker_id, r.deviation_pct, r.status])).toEqual([
      ["w50", 50, "alert"],
      ["w10", 10, "ok"],
      ["today", 100, "alert"],
      ["done", 100, "alert"],
    ]);
    const notify = rowsToNotify(rows, new Set(["done|2026-12-08"]), "2026-12-10");
    expect(notify.map((r) => r.worker_id)).toEqual(["w50"]);
  });
});

describe("rated speed (G16)", () => {
  it("compares output per production hour to a percentage of rated speed", () => {
    const result = compareToRated({ goodUnits: 10000, productionSeconds: 3600, ratedUnitsPerHour: 17000, lowOutputPct: 80 });
    expect(result.unitsPerHour).toBe(10000);
    expect(result.pctOfRated).toBeCloseTo(58.82, 2);
    expect(result.isLow).toBe(true);
    expect(compareToRated({ goodUnits: 15000, productionSeconds: 3600, ratedUnitsPerHour: 17000, lowOutputPct: 80 }).isLow).toBe(false);
    expect(compareToRated({ goodUnits: 100, productionSeconds: 3600, ratedUnitsPerHour: null, lowOutputPct: 80 })).toEqual({ unitsPerHour: 100, pctOfRated: null, isLow: false });
  });

  it("replaces the global 10/h minimum with a % of the station's rated speed", () => {
    expect(minimumGoodPerHour()).toBe(10);
    expect(minimumGoodPerHour({ ratedUnitsPerHour: 17000, lowOutputPct: 80 })).toBe(13600);
    const session = { totalGood: 10000, totalScrap: 0, durationSeconds: 3600 };
    expect(calculateSessionFlags(session, 0, 0).lowProduction).toBe(false);
    expect(calculateSessionFlags(session, 0, 0, { ratedUnitsPerHour: 17000, lowOutputPct: 80 }).lowProduction).toBe(true);
  });
});

describe("labour cost per PKA (HR only)", () => {
  const rates = [
    { workerId: "a", hourlyRate: 50, effectiveFrom: "2026-01-01" },
    { workerId: "a", hourlyRate: 60, effectiveFrom: "2026-12-10" },
  ];

  it("uses the rate in force on each work day", () => {
    expect(pickRate(rates, "a", "2026-12-09")).toBe(50);
    expect(pickRate(rates, "a", "2026-12-10")).toBe(60);
    expect(pickRate(rates, "a", "2025-12-31")).toBeNull();
    expect(pickRate(rates, "b", "2026-12-10")).toBeNull();
  });

  it("costs hours with a rate and counts hours without one", () => {
    const costs = costJobLabor(
      [
        { workDate: "2026-12-09", jobId: "j1", workerId: "a", totalSeconds: 3600, productionSeconds: 3000 },
        { workDate: "2026-12-10", jobId: "j1", workerId: "a", totalSeconds: 1800, productionSeconds: 1800 },
        { workDate: "2026-12-10", jobId: "j1", workerId: "b", totalSeconds: 900, productionSeconds: 900 },
      ],
      rates,
    );
    expect(costs.get("j1")).toEqual({ cost: 80, costedSeconds: 5400, uncostedSeconds: 900 });
  });

  it("gates HR data to admins (decision Q1)", () => {
    expect(canAccessHr({ portal_role: "admin" })).toBe(true);
    expect(canAccessHr({ portal_role: "purchasing" })).toBe(false);
    expect(canAccessHr({ portal_role: "sales" })).toBe(false);
    expect(canAccessHr(null)).toBe(false);
  });
});

describe("report range", () => {
  it("defaults to the last 7 Israel days and rejects bad or huge ranges", () => {
    expect(parseLaborRange(null, null, new Date("2026-12-10T10:00:00Z"))).toEqual({ from: "2026-12-04", to: "2026-12-10" });
    expect(parseLaborRange("2026-12-10", "2026-12-01")).toBeNull();
    expect(parseLaborRange("2026-01-01", "2026-12-01")).toBeNull();
    expect(parseLaborRange("bad", "2026-12-01")).toBeNull();
  });
});
