import { describe, expect, it } from "vitest";
import { byWorker, decorate, exceptionOf, payrollSheets, totalsOf, type AttendanceRow } from "@/app/admin/hr/attendance/_components/attendance-model";
import { addDays, weekNumber, weekStartOf } from "@/app/admin/hr/labor/_components/hr-data";

const base: AttendanceRow = {
  worker_id: "w1", work_date: "2026-12-08", worker_name: "דנה", worker_code: "12", department: null,
  clock_in_at: "2026-12-08T05:00:00Z", clock_out_at: "2026-12-08T14:00:00Z", gross_source: "app", gross_seconds: 9 * 3600,
  app_clock_in_at: "2026-12-08T05:00:00Z", session_count: 2, station_seconds: 8 * 3600, production_seconds: 6 * 3600,
  setup_seconds: 3600, stoppage_seconds: 3600, idle_seconds: 3600, first_session_at: null, first_production_at: null,
  first_production_delay_seconds: null, good_units: 100, scrap_units: 0, deviation_pct: 11.1, status: "ok", notified_at: null,
};

describe("attendance model (§5.18)", () => {
  const now = new Date("2026-12-10T10:00:00Z");

  it("renders nothing for a normal day and flags deviations", () => {
    expect(exceptionOf(base, "2026-12-10", now)).toBeNull();
    expect(exceptionOf({ ...base, status: "watch" }, "2026-12-10", now)).toMatchObject({ text: "לבדיקה", flagged: true });
    expect(exceptionOf({ ...base, status: "alert", deviation_pct: 52 }, "2026-12-10", now)).toMatchObject({ text: "חריגה 52%", tone: "late" });
    expect(exceptionOf({ ...base, gross_seconds: 13 * 3600 }, "2026-12-10", now)).toMatchObject({ text: "מעל 12 ש׳", tone: "late" });
  });

  it("flags net above gross as a data-quality check with a tooltip, past a 5-minute slack", () => {
    const over = exceptionOf({ ...base, station_seconds: 10 * 3600, deviation_pct: -11.1 }, "2026-12-10", now);
    expect(over).toMatchObject({ key: "netOverGross", text: "לבדיקה", tone: "due", flagged: true });
    expect(over?.title).toContain("גבוה מזמן הנוכחות");
    expect(exceptionOf({ ...base, station_seconds: 9 * 3600 + 120 }, "2026-12-10", now)).toBeNull();
    expect(exceptionOf({ ...base, gross_seconds: null, station_seconds: 10 * 3600 }, "2026-12-10", now)).toBeNull();
  });

  it("shows an open shift today as 'במשמרת', never a clock time, and a past open punch as a missing exit", () => {
    const openToday = { ...base, work_date: "2026-12-10", gross_source: "connecteam" as const, clock_out_at: null, gross_seconds: null, status: "no_clock" as const };
    expect(exceptionOf(openToday, "2026-12-10", now)).toMatchObject({ key: "onShift", text: "במשמרת", flagged: false });
    const appActive = { ...base, work_date: "2026-12-10", clock_out_at: "2026-12-10T09:55:00Z" };
    expect(exceptionOf(appActive, "2026-12-10", now)?.key).toBe("onShift");
    expect(exceptionOf({ ...openToday, work_date: "2026-12-09" }, "2026-12-10", now)).toMatchObject({ text: "חסרה יציאה", tone: "late" });
  });

  it("puts flagged rows first and keeps open shifts out of the gross total", () => {
    const rows = decorate([
      base,
      { ...base, worker_id: "w2", worker_name: "אבי", status: "watch" },
      { ...base, worker_id: "w3", worker_name: "גיל", work_date: "2026-12-10", gross_source: "csv", clock_out_at: null, gross_seconds: null },
    ], "2026-12-10", now);
    expect(rows.map((row) => row.worker_id)).toEqual(["w2", "w3", "w1"]);
    const totals = totalsOf(rows);
    expect(totals).toMatchObject({ flagged: 1, onShift: 1, gross: 18 * 3600, net: 24 * 3600 });
    expect(byWorker(rows)[0].workerId).toBe("w2");
  });

  it("builds the payroll sheet in Oketz order with decimal hours", () => {
    const [detail, summary] = payrollSheets(decorate([{ ...base, gross_seconds: 7 * 3600 + 30 * 60 }], "2026-12-10", now));
    expect(detail.columns.slice(0, 7).map((c) => c.label)).toEqual(["מספר עובד", "שם", "תאריך", "כניסה", "יציאה", "שעות ברוטו", "שעות נטו"]);
    expect(detail.rows[0]).toMatchObject({ code: "12", date: "2026-12-08", gross: 7.5, net: 8 });
    expect(detail.columns.find((c) => c.key === "gross")).toMatchObject({ type: "hours", sum: true });
    expect(summary.rows[0]).toMatchObject({ days: 1, gross: 7.5, net: 8 });
  });

  it("counts Israeli weeks from Sunday", () => {
    expect(weekStartOf("2026-12-03")).toBe("2026-11-29");
    expect(weekNumber("2026-11-29")).toBe(49);
    expect(addDays("2026-11-29", 6)).toBe("2026-12-05");
  });
});
