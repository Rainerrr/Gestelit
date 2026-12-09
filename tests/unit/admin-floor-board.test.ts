import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildFloorRows,
  compareUrgency,
  filterFloorRows,
  findFloorRow,
  floorCounts,
  sortFloorRows,
  stuckCount,
  type FloorRow,
} from "@/app/admin/jobs/_components/floor-data";
import {
  blockerWord,
  moveStation,
  releaseBlockers,
  releaseCounts,
  routePayload,
  toReleaseRow,
  type WorkOrderRow,
} from "@/app/admin/release/_components/release-data";
import { buildSessionEvents, buildTimeStrip, sessionMinutes } from "@/app/admin/session/[id]/_components/session-events";
import type { JobWithStats } from "@/lib/data/jobs";
import type { LiveJobProgress, ReportWithDetails, StatusDefinition } from "@/lib/types";
import type { CompletedSession } from "@/lib/data/admin-dashboard";
import type { SessionDetailStream } from "@/lib/hooks/useRealtimeSession";

/** P2a (admin spec §5.4–5.6): floor board, shift page and release, pure logic. */

const NOW = new Date("2026-12-09T10:00:00+02:00"); // Wednesday
const day = (offset: number) => new Date(NOW.getTime() + offset * 86_400_000).toISOString().slice(0, 10);

const job = (id: string, number: string, due: string | null, extra: Partial<JobWithStats> = {}): JobWithStats => ({
  job: { id, job_number: number, customer_name: `לקוח ${number}`, description: `מוצר ${number}`, due_date: due },
  totalGood: 0,
  totalScrap: 0,
  sessionCount: 0,
  isCompleted: false,
  plannedQuantity: 2500,
  jobItemCount: 1,
  completedItemCount: 0,
  ...extra,
});

const live = (jobId: string, steps: Array<{ station: string; good: number; active?: boolean; updated?: string }>, activeSessionCount = 0): LiveJobProgress => ({
  job: { id: jobId, job_number: "x" },
  activeSessionCount,
  activeStationIds: [],
  jobItems: [{
    jobItem: {
      id: `${jobId}-item`,
      job_id: jobId,
      name: "חוברת",
      planned_quantity: 100,
      is_active: true,
      wip_balances: steps.map((step, index) => ({ id: `w${index}`, job_item_id: `${jobId}-item`, job_item_step_id: `${jobId}-s${index}`, good_reported: step.good, scrap_reported: 0, updated_at: step.updated })),
    } as never,
    wipDistribution: steps.map((step, index) => ({
      jobItemStepId: `${jobId}-s${index}`,
      stationId: step.station,
      stationName: step.station,
      position: index + 1,
      isTerminal: index === steps.length - 1,
      goodReported: step.good,
      scrapReported: 0,
      hasActiveSession: Boolean(step.active),
    })),
    completedGood: steps[steps.length - 1]?.good ?? 0,
    completedScrap: 0,
    plannedQuantity: 100,
  }],
});

describe("floor board", () => {
  const jobs = [
    job("a", "91020", day(2)),
    job("b", "91018", day(-5)),
    job("c", "91019", day(-1)),
    job("d", "91021", day(0)),
    job("e", "91022", null, { jobItemCount: 0 }),
    job("f", "91000", day(-40), { isCompleted: true, totalGood: 2500 }),
  ];
  const progress = [
    live("a", [{ station: "אופסט", good: 100 }, { station: "כריכה", good: 40, active: true, updated: "2026-12-09T07:00:00Z" }, { station: "אריזה", good: 0 }], 1),
    live("b", [{ station: "אופסט", good: 100 }, { station: "כריכה", good: 30, updated: "2026-12-06T07:00:00Z" }]),
    live("c", [{ station: "אופסט", good: 0 }]),
    live("d", [{ station: "אופסט", good: 0 }]),
    live("e", []),
  ];
  const malfunctions = [{ id: "m1", type: "malfunction", status: "open", station_id: "כריכה", session: { job_id: "b" } }] as unknown as ReportWithDetails[];
  const sessions = [
    { id: "s1", jobId: "f", endedAt: "2026-12-01T12:00:00Z", durationSeconds: 8 * 3600, productionTimeSeconds: 6 * 3600, setupTimeSeconds: 1800 },
    { id: "s2", jobId: "f", endedAt: "2026-12-02T12:00:00Z", durationSeconds: 3600, productionTimeSeconds: 1800, setupTimeSeconds: 600 },
  ] as unknown as CompletedSession[];
  const rows = buildFloorRows({ jobs, progress, malfunctions, sessions, now: NOW });

  it("sorts by urgency: most-late first, then today, then due ascending, undated last", () => {
    const order = [...rows].filter((row) => !row.done).sort(compareUrgency).map((row) => row.number);
    expect(order).toEqual(["91018", "91019", "91021", "91020", "91022"]);
  });

  it("shows the current station and marks the station with an open malfunction", () => {
    const a = rows.find((row) => row.id === "a") as FloorRow;
    expect(a.currentStation?.name).toBe("כריכה");
    expect(a.route.map((step) => step.state)).toEqual(["done", "current", "pending"]);
    const b = rows.find((row) => row.id === "b") as FloorRow;
    expect(b.route.find((step) => step.name === "כריכה")?.malfunction).toBe(true);
    expect(b.openMalfunctions).toBe(1);
  });

  it("counts the figures, and every figure filters to the same count", () => {
    const open = rows.filter((row) => !row.done);
    const counts = floorCounts(open, NOW);
    expect(counts).toMatchObject({ late: 2, today: 1, missingSetup: 1 });
    for (const figure of ["late", "today", "week", "noShift", "missingSetup"] as const) {
      const filtered = filterFloorRows(rows, { status: "open", figure, q: "", customer: null, station: null, tests: false }, NOW);
      expect(filtered.length).toBe(counts[figure]);
    }
  });

  it("finds a stuck job (current station silent for more than a day)", () => {
    expect(stuckCount(rows.filter((row) => !row.done), NOW)).toBe(1);
  });

  it("never reads 0/0 when the route feed failed: the row says the route did not load", () => {
    const failed = buildFloorRows({ jobs, progress: null, malfunctions: null, sessions: null, now: NOW });
    const a = failed.find((row) => row.id === "a") as FloorRow;
    expect(a.routeState).toBe("failed");
    expect(a.activeSessions).toBeNull();
    expect(a.openMalfunctions).toBeNull();
    expect(floorCounts(failed.filter((row) => !row.done), NOW).noShift).toBeNull();
  });

  it("done view: gross, net and setup from the ended shifts, closed at the last shift", () => {
    const f = rows.find((row) => row.id === "f") as FloorRow;
    expect(f).toMatchObject({ done: true, grossMinutes: 540, netMinutes: 390, setupMinutes: 40, closedAt: "2026-12-02T12:00:00Z", lastSessionId: "s2" });
    const done = filterFloorRows(rows, { status: "done", figure: null, q: "", customer: null, station: null, tests: false, from: "2026-12-01", to: "2026-12-09" }, NOW);
    expect(done.map((row) => row.number)).toEqual(["91000"]);
  });

  it("opens the drawer from a job number or an id (global search sends the number)", () => {
    expect(findFloorRow(rows, "91018")?.id).toBe("b");
    expect(findFloorRow(rows, "b")?.number).toBe("91018");
    expect(findFloorRow(rows, "nope")).toBeNull();
  });

  it("sorts unknown values last in both directions", () => {
    const asc = sortFloorRows(rows.filter((row) => !row.done), { key: "lastReport", dir: "asc" });
    const desc = sortFloorRows(rows.filter((row) => !row.done), { key: "lastReport", dir: "desc" });
    expect(asc[0].number).toBe("91018");
    expect(desc[0].number).toBe("91020");
    expect(asc[asc.length - 1].lastReportAt).toBeNull();
    expect(desc[desc.length - 1].lastReportAt).toBeNull();
  });
});

describe("release from BINA", () => {
  const order = (id: string, extra: Partial<WorkOrderRow> = {}): WorkOrderRow => ({
    bina_id: id,
    work_order_id: Number(id),
    customer_name: "דפוס לוי",
    title: "חוברת A5",
    status_text: "3 . בעבודה",
    bina_quantity: 2500,
    due_at: day(3),
    synced_at: null,
    gestelit_job_id: null,
    gestelit_job_number: null,
    gestelit_planned_quantity: null,
    gestelit_completed_good: null,
    ...extra,
  });

  it("mirrors the release RPC blockers", () => {
    expect(releaseBlockers(order("1"))).toEqual([]);
    expect(releaseBlockers(order("2", { bina_quantity: 0 }))).toEqual(["חסרה כמות מוצר מוגמר תקינה בכותרת BINA"]);
    expect(releaseBlockers(order("3", { title: " " }))).toContain("חסרים שם לקוח או תיאור עבודה");
    expect(releaseBlockers(order("4", { status_text: "5 . אין קבצים" })).map(blockerWord)).toEqual(["חסרים קבצים"]);
    expect(releaseBlockers(order("5", { customer_name: "???? בע״מ" })).map(blockerWord)).toEqual(["טקסט פגום"]);
  });

  it("counts waiting, ready, missing setup and due this week", () => {
    const rows = [order("1"), order("2", { bina_quantity: null }), order("3", { due_at: day(20) })].map((row) => toReleaseRow(row, NOW));
    expect(releaseCounts(rows, NOW)).toEqual({ waiting: 3, ready: 2, blocked: 1, week: 2 });
  });

  it("keeps the template when its order is unchanged and sends a custom route with approval flags otherwise", () => {
    const route = [{ id: "s1", name: "אופסט", approval: true }, { id: "s2", name: "כריכה", approval: false }];
    expect(routePayload(route, { id: "p", stationIds: ["s1", "s2"] }).pipeline_preset_id).toBe("p");
    const moved = moveStation(route, 1, 0);
    expect(moved.map((station) => station.id)).toEqual(["s2", "s1"]);
    expect(routePayload(moved, { id: "p", stationIds: ["s1", "s2"] })).toEqual({
      pipeline_preset_id: null,
      station_ids: ["s2", "s1"],
      first_product_approval_flags: { s2: false, s1: true },
    });
  });
});

describe("shift page", () => {
  const statuses = [
    { id: "prod", machine_state: "production" },
    { id: "setup", machine_state: "setup" },
    { id: "stop", machine_state: "stoppage" },
  ] as unknown as StatusDefinition[];
  const t = (minutes: number) => Date.parse("2026-12-09T05:00:00Z") + minutes * 60_000;
  const session = {
    workerName: "מורן",
    durationSeconds: 485 * 60,
    setupTimeSeconds: 45 * 60,
    stoppageTimeSeconds: 40 * 60,
    malfunctions: [{ id: "m", stationReasonId: "r1", description: "רצועה", status: "open", createdAt: "2026-12-09T06:00:00Z", reporterName: "מורן", statusEventStartedAt: "2026-12-09T06:00:00Z", statusEventEndedAt: "2026-12-09T06:40:00Z", imageUrl: null }],
    generalReports: [],
    scrapReports: [{ id: "x", description: null, status: "new", createdAt: "2026-12-09T09:00:00Z", reporterName: "מורן", jobItemName: "חוברת", imageUrl: null }],
  } as unknown as SessionDetailStream;

  it("net = gross − setup − stoppage", () => {
    expect(sessionMinutes(session)).toEqual({ gross: 485, setup: 45, stoppage: 40, net: 400 });
  });

  it("lists status segments and reports in time order, with the open malfunction marked", () => {
    const segments = [
      { status: "setup", start: t(0), end: t(45), label: "הכנה" },
      { status: "prod", start: t(45), end: t(60), label: "ייצור", jobItemName: "חוברת" },
      { status: "stop", start: t(60), end: t(100), label: "תקלה", reportReasonLabel: "רצועה" },
    ];
    const events = buildSessionEvents({ session, segments, statuses, stationReasons: [{ id: "r1", label_he: "תקלת מכונה", label_ru: "", is_active: true }] });
    expect(events.map((event) => event.kind)).toEqual(["setup", "production", "stoppage", "malfunction", "scrap"]);
    expect(events.find((event) => event.kind === "malfunction")).toMatchObject({ reason: "תקלת מכונה · רצועה", minutes: 40, mark: { text: "פתוחה" } });
    expect(events.find((event) => event.kind === "production")?.reason).toBe("חוברת");
  });

  it("builds the time strip with idle gaps, clipped to the shift", () => {
    const parts = buildTimeStrip([
      { status: "setup", start: t(-10), end: t(30), label: "הכנה" },
      { status: "prod", start: t(40), end: t(90), label: "ייצור" },
    ], statuses, t(0), t(120));
    expect(parts.map((part) => [part.kind, (part.end - part.start) / 60_000])).toEqual([
      ["setup", 30], ["idle", 10], ["production", 50], ["idle", 30],
    ]);
  });
});

describe("P2a copy", () => {
  const ROOT = path.resolve(__dirname, "../..");
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const full = path.join(dir, name);
      return statSync(full).isDirectory() ? walk(full) : /\.(ts|tsx)$/.test(name) ? [full] : [];
    });
  const files = ["app/admin/release", "app/admin/jobs", "app/admin/session"].flatMap((dir) => walk(path.join(ROOT, dir)));
  const text = files.map((file) => readFileSync(file, "utf8")).join("\n");

  it("has no planning wording, no hard-coded 2024 and no font-mono", () => {
    expect(text).not.toMatch(/תכנון|תוכנית ייצור|עומס|יצירת עבודה/);
    expect(text).not.toMatch(/2024/);
    expect(text).not.toMatch(/font-mono|bg-gradient/);
  });

  it("states that the PKA is unchanged in BINA and every route station sees the job", () => {
    const sheet = readFileSync(path.join(ROOT, "app/admin/release/_components/release-sheet.tsx"), "utf8");
    expect(sheet).toContain("הפק״ע קיימת ב-BINA ואינה משתנה; כאן רק בוחרים מסלול תחנות ומשחררים לעובדים");
    expect(sheet).toContain("כל התחנות במסלול יראו את העבודה");
    expect(sheet).toContain("שחרור לרצפה – העובדים יראו בתחנות");
    expect(sheet).not.toContain("בתחנה הראשונה");
  });

  it("reads a force-closed shift as נסגרה אוטומטית, never הושלמה", () => {
    const page = readFileSync(path.join(ROOT, "app/admin/session/[id]/page.tsx"), "utf8");
    expect(page).toContain("נסגרה אוטומטית");
    expect(page).not.toContain("הושלמה");
  });
});
