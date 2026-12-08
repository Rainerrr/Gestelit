import { describe, expect, it } from "vitest";
import { israelLocalToUtc, parseAttendanceCsv, parseDateCell } from "@/lib/labor/attendance-csv";
import {
  ConnecteamNotImplementedError,
  getConnecteamSource,
  isConnecteamEnabled,
  toAttendanceRows,
} from "@/lib/integrations/connecteam";
import { cronAuthState } from "@/lib/auth/cron-auth";

describe("israelLocalToUtc", () => {
  it("handles winter and summer time", () => {
    expect(israelLocalToUtc("2026-12-10", "07:00:00")).toBe("2026-12-10T05:00:00.000Z");
    expect(israelLocalToUtc("2026-07-10", "07:00:00")).toBe("2026-07-10T04:00:00.000Z");
  });
});

describe("parseDateCell", () => {
  it("accepts ISO and Israeli day-first dates and rejects impossible ones", () => {
    expect(parseDateCell("2026-12-10")).toBe("2026-12-10");
    expect(parseDateCell("10/12/2026")).toBe("2026-12-10");
    expect(parseDateCell("10.12.26")).toBe("2026-12-10");
    expect(parseDateCell("31/02/2026")).toBeNull();
    expect(parseDateCell("12-10")).toBeNull();
  });
});

describe("parseAttendanceCsv", () => {
  it("reads Hebrew headers, converts Israel time to UTC and handles night shifts", () => {
    const csv = "﻿קוד עובד,תאריך,כניסה,יציאה\n101,10/12/2026,07:00,15:30\n102,10/12/2026,22:00,06:00\n";
    const { punches, errors } = parseAttendanceCsv(csv);
    expect(errors).toEqual([]);
    expect(punches).toHaveLength(2);
    expect(punches[0]).toMatchObject({
      workerCode: "101",
      workDate: "2026-12-10",
      clockInAt: "2026-12-10T05:00:00.000Z",
      clockOutAt: "2026-12-10T13:30:00.000Z",
      externalId: "csv:code:101:2026-12-10T07:00:00",
    });
    expect(punches[1].clockOutAt).toBe("2026-12-11T04:00:00.000Z");
  });

  it("reads English headers, semicolons, external ids and stamps with their own date", () => {
    const csv = 'employee_id;external_id;clock_in;clock_out\n"CT-9";e-1;2026-12-10 06:55;2026-12-10 16:05\n';
    const { punches, errors } = parseAttendanceCsv(csv);
    expect(errors).toEqual([]);
    expect(punches[0]).toMatchObject({ externalHrId: "CT-9", externalId: "e-1", workDate: "2026-12-10", clockInAt: "2026-12-10T04:55:00.000Z" });
  });

  it("reports bad rows by line and keeps good ones; re-import keys are stable", () => {
    const csv = [
      "worker_code,date,clock_in,clock_out",
      "101,2026-12-10,07:00,",
      ",2026-12-10,07:00,08:00",
      "103,2026-13-10,07:00,08:00",
      "104,2026-12-10,7h,08:00",
      "101,2026-12-10,07:00,",
    ].join("\n");
    const { punches, errors } = parseAttendanceCsv(csv);
    expect(punches).toHaveLength(1);
    expect(punches[0].clockOutAt).toBeNull();
    expect(errors).toEqual([
      { line: 3, error: "MISSING_WORKER" },
      { line: 4, error: "INVALID_DATE" },
      { line: 5, error: "INVALID_CLOCK_IN" },
      { line: 6, error: "DUPLICATE_ROW" },
    ]);
    expect(parseAttendanceCsv(csv).punches[0].externalId).toBe(punches[0].externalId);
  });

  it("rejects files without a worker or clock-in column", () => {
    expect(parseAttendanceCsv("name,date\nא,2026-12-10").errors[0].error).toBe("MISSING_WORKER_COLUMN");
    expect(parseAttendanceCsv("worker_code,date\n1,2026-12-10").errors[0].error).toBe("MISSING_CLOCK_IN_COLUMN");
    expect(parseAttendanceCsv("").errors[0].error).toBe("EMPTY_FILE");
  });
});

describe("Connecteam adapter (no API access yet)", () => {
  it("stays disabled without CONNECTEAM_API_KEY", () => {
    expect(isConnecteamEnabled({})).toBe(false);
    expect(isConnecteamEnabled({ CONNECTEAM_API_KEY: "  " })).toBe(false);
    expect(getConnecteamSource({})).toBeNull();
  });

  it("fails loudly instead of calling guessed endpoints when enabled", async () => {
    const source = getConnecteamSource({ CONNECTEAM_API_KEY: "test-key" });
    expect(source).not.toBeNull();
    await expect(source!.fetchClockEntries({ from: "2026-12-09", to: "2026-12-10" })).rejects.toBeInstanceOf(
      ConnecteamNotImplementedError,
    );
  });

  it("maps entries to attendance rows by external HR id and reports unknown employees", () => {
    const { rows, unmatched } = toAttendanceRows(
      [
        { externalId: "a1", externalHrId: "CT-1", clockInAt: "2026-12-09T22:30:00.000Z", clockOutAt: null, locationOk: true },
        { externalId: "a2", externalHrId: "CT-404", clockInAt: "2026-12-10T05:00:00.000Z", clockOutAt: null },
      ],
      new Map([["CT-1", "worker-1"]]),
      "connecteam",
      "batch",
    );
    // 22:30Z on 9 Dec is 00:30 on 10 Dec in Israel
    expect(rows).toEqual([
      {
        worker_id: "worker-1",
        work_date: "2026-12-10",
        clock_in_at: "2026-12-09T22:30:00.000Z",
        clock_out_at: null,
        source: "connecteam",
        external_id: "a1",
        location_ok: true,
        import_batch: "batch",
      },
    ]);
    expect(unmatched.map((u) => u.externalHrId)).toEqual(["CT-404"]);
  });
});

describe("cron auth", () => {
  const request = (auth?: string) => new Request("http://localhost/api/cron/x", { headers: auth ? { authorization: auth } : {} });
  it("is disabled without CRON_SECRET and checks the bearer token otherwise", () => {
    const secret = "s3cret-s3cret-s3cret-s3cret";
    expect(cronAuthState(request("Bearer s"), {})).toBe("disabled");
    expect(cronAuthState(request(), { CRON_SECRET: secret })).toBe("unauthorized");
    expect(cronAuthState(request("Bearer nope"), { CRON_SECRET: secret })).toBe("unauthorized");
    expect(cronAuthState(request(`Bearer ${secret}`), { CRON_SECRET: secret })).toBe("ok");
    // Same rule as the sales reminder crons: trimmed secret, any-case Bearer, 24+ characters.
    expect(cronAuthState(request(`bearer ${secret}`), { CRON_SECRET: `${secret}\n` })).toBe("ok");
    expect(cronAuthState(request("Bearer s3cret"), { CRON_SECRET: "s3cret" })).toBe("unauthorized");
  });
});
