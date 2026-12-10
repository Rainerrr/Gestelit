import { describe, expect, it } from "vitest";
import type { CompletedSession } from "@/lib/data/admin-dashboard";
import { downtimeByStation } from "@/app/admin/reports/_components/floor-reports-data";

// דיווחי רצפה › השבתה לפי תחנה: the totals row must count every closed shift of the period, not only the shifts of
// stations that stopped (the month read "44 משמרות" while it had 63).
const session = (stationId: string, stationName: string, stoppageMinutes: number) =>
  ({ stationId, stationName, stoppageTimeSeconds: stoppageMinutes * 60 }) as unknown as CompletedSession;

const sum = (rows: { minutes: number; sessions: number }[]) => ({
  minutes: rows.reduce((total, row) => total + row.minutes, 0),
  sessions: rows.reduce((total, row) => total + row.sessions, 0),
});

describe("downtimeByStation", () => {
  it("keeps stations without downtime as one muted row at the end, so the shift total is the period's", () => {
    const sessions = [
      session("cut", "חיתוך", 30),
      session("cut", "חיתוך", 10),
      session("offset", "אופסט", 20),
      session("digital", "דפוס דיגיטלי", 0),
      session("digital", "דפוס דיגיטלי", 0),
      session("lam", "למינציה", 0),
    ];
    const rows = downtimeByStation(sessions);
    expect(rows.map((row) => row.station)).toEqual(["חיתוך", "אופסט", "ללא השבתה (2 תחנות)"]);
    expect(rows.at(-1)).toMatchObject({ key: "__idle", minutes: 0, sessions: 3, other: true });
    expect(sum(rows)).toEqual({ minutes: 60, sessions: sessions.length });
  });

  it("folds the tail past the limit and still counts every shift", () => {
    const sessions = [
      ...["a", "b", "c", "d", "e", "f", "g"].map((id, index) => session(id, `תחנה ${id}`, 70 - index * 10)),
      session("idle", "אריזה", 0),
    ];
    const rows = downtimeByStation(sessions, 6);
    expect(rows).toHaveLength(6);
    expect(rows[4]).toMatchObject({ key: "__other", station: "שאר התחנות (3)", minutes: 60, sessions: 3 });
    expect(rows[5]).toMatchObject({ key: "__idle", station: "ללא השבתה (תחנה אחת)", sessions: 1 });
    expect(sum(rows)).toEqual({ minutes: 280, sessions: sessions.length });
  });

  it("lists each idle station on its own row for the Excel", () => {
    const rows = downtimeByStation([session("cut", "חיתוך", 5), session("lam", "למינציה", 0)], 1000, { groupIdle: false });
    expect(rows.map((row) => [row.station, row.minutes, row.sessions])).toEqual([["חיתוך", 5, 1], ["למינציה", 0, 1]]);
  });

  it("returns no rows when no shift stopped, so the empty line explains it", () => {
    expect(downtimeByStation([session("cut", "חיתוך", 0)])).toEqual([]);
  });
});
