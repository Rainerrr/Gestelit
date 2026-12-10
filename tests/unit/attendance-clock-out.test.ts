import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * hr-people round-2 fixes (admin spec §5.18):
 *  - HR can correct the in-app clock-out (the drawer edits clock-in and clock-out, one save each way).
 *  - The route is HR-only and validates before writing.
 *  - A net-over-gross day shows no deviation ("—"), never a contradictory "0%".
 */
const mocks = vi.hoisted(() => ({ requireHrUser: vi.fn(), correctAppClockOut: vi.fn() }));

vi.mock("@/lib/auth/hr-route", () => ({ requireHrUser: mocks.requireHrUser }));
vi.mock("@/lib/data/attendance", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/data/attendance")>()),
  correctAppClockOut: mocks.correctAppClockOut,
}));

import { PUT } from "@/app/api/admin/hr/attendance/clock-out/route";
import { ForbiddenError } from "@/lib/auth/permissions";
import { clockOutError, jerusalemLocalIso, parseClockOutCorrection } from "@/lib/labor/clock-in-correction";
import { deviationOf } from "@/app/admin/hr/attendance/_components/attendance-model";

const WORKER = "6f1c2a43-3b0e-4a51-9a39-0f9f0d1b2c3d";
const put = (body: unknown) =>
  PUT(new Request("http://127.0.0.1:3100/api/admin/hr/attendance/clock-out", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));

describe("clock-out correction: pure rules", () => {
  it("converts an Israel wall-clock time to the right instant in winter and summer", () => {
    expect(jerusalemLocalIso("2026-12-08", "16:30")).toBe("2026-12-08T14:30:00.000Z");
    expect(jerusalemLocalIso("2026-07-01", "16:30")).toBe("2026-07-01T13:30:00.000Z");
    expect(jerusalemLocalIso("2026-12-08", "00:05")).toBe("2026-12-07T22:05:00.000Z");
  });

  it("needs a clock-in, refuses the future and a clock-out before the clock-in", () => {
    const now = new Date("2026-12-10T12:00:00Z");
    expect(clockOutError("2026-12-08T14:30:00.000Z", null, now)).toBe("CLOCK_OUT_NO_CLOCK_IN");
    expect(clockOutError("2026-12-10T13:00:00.000Z", "2026-12-10T05:00:00.000Z", now)).toBe("CLOCK_OUT_IN_FUTURE");
    expect(clockOutError("2026-12-08T04:00:00.000Z", "2026-12-08T05:00:00.000Z", now)).toBe("CLOCK_OUT_BEFORE_CLOCK_IN");
    expect(clockOutError("2026-12-08T14:30:00.000Z", "2026-12-08T05:00:00.000Z", now)).toBeNull();
  });

  it("requires a valid worker, day, time and a reason", () => {
    expect(parseClockOutCorrection({ workerId: WORKER, workDate: "2026-12-08", time: "16:30", note: "שכח לצאת" })).toMatchObject({ ok: true });
    expect(parseClockOutCorrection({ workerId: WORKER, workDate: "2026-12-08", time: "16:30", note: "" })).toEqual({ ok: false, error: "CLOCK_IN_NOTE_REQUIRED" });
    expect(parseClockOutCorrection({ workerId: WORKER, workDate: "2026-12-08", time: "25:00", note: "סיבה" })).toEqual({ ok: false, error: "INVALID_TIME" });
    expect(parseClockOutCorrection({ workerId: "x", workDate: "2026-12-08", time: "16:30", note: "סיבה" })).toEqual({ ok: false, error: "INVALID_WORKER" });
  });

  it("shows no deviation when net exceeds gross", () => {
    expect(deviationOf({ gross_seconds: 3 * 3600 + 29 * 60, station_seconds: 4 * 3600 + 50 * 60, deviation_pct: 0 })).toBeNull();
    expect(deviationOf({ gross_seconds: 8 * 3600, station_seconds: 7 * 3600, deviation_pct: 12.5 })).toBe(12.5);
  });
});

describe("PUT /api/admin/hr/attendance/clock-out", () => {
  beforeEach(() => {
    mocks.requireHrUser.mockReset();
    mocks.correctAppClockOut.mockReset();
  });

  it("is HR only and writes nothing for anyone else", async () => {
    mocks.requireHrUser.mockRejectedValue(new ForbiddenError("HR access required"));
    const response = await put({ workerId: WORKER, workDate: "2026-12-08", time: "16:30", note: "שכח לצאת" });
    expect(response.status).toBe(403);
    expect(mocks.correctAppClockOut).not.toHaveBeenCalled();
  });

  it("rejects an invalid body before writing", async () => {
    mocks.requireHrUser.mockResolvedValue({ id: "hr-1" });
    const response = await put({ workerId: WORKER, workDate: "2026-12-08", time: "16:30", note: "" });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "CLOCK_IN_NOTE_REQUIRED" });
    expect(mocks.correctAppClockOut).not.toHaveBeenCalled();
  });

  it("saves as the signed-in HR user and maps rule errors to 400", async () => {
    mocks.requireHrUser.mockResolvedValue({ id: "hr-1" });
    mocks.correctAppClockOut.mockResolvedValueOnce("2026-12-08T14:30:00.000Z");
    const ok = await put({ workerId: WORKER, workDate: "2026-12-08", time: "16:30", note: "שכח לצאת" });
    expect(ok.status).toBe(200);
    expect(mocks.correctAppClockOut).toHaveBeenCalledWith({ workerId: WORKER, workDate: "2026-12-08", time: "16:30", note: "שכח לצאת" }, "hr-1");

    mocks.correctAppClockOut.mockRejectedValueOnce(new Error("CLOCK_OUT_BEFORE_CLOCK_IN"));
    const bad = await put({ workerId: WORKER, workDate: "2026-12-08", time: "03:00", note: "שכח לצאת" });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: "CLOCK_OUT_BEFORE_CLOCK_IN" });
  });
});
