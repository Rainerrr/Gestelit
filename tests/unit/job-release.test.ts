import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Plan 2.2 (P3): a job released with a future date is invisible at every station and cannot
 * be bound; with today's date it appears at every route station. Each worker data function in
 * lib/data/job-items.ts runs against the same in-memory fixture with one released job (J-NOW),
 * one released earlier (J-PAST) and one scheduled for tomorrow (J-LATER).
 */
const { db } = vi.hoisted(() => ({ db: { from: (table: string): unknown => table } }));
vi.mock("@/lib/supabase/client", () => ({ createServiceSupabase: () => db }));

import {
  getAvailableJobsForStation,
  getJobItemsForStationAndJob,
  getJobItemCountsByStation,
  getJobItemsAtStation,
  fetchJobItemsForStationSelection,
  fetchJobItemsForJob,
  resolveJobItemForStation,
  getJobAllowedStationIds,
  jobHasJobItems,
} from "@/lib/data/job-items";
import {
  instantToReleaseDate,
  isJobReleased,
  normalizeReleaseDate,
  releaseCutoff,
  releaseDateToInstant,
} from "@/lib/data/job-release";

const STATION_A = "st-a";
const STATION_B = "st-b";
const tomorrowIso = () => releaseCutoff(new Date()).toISOString();

type Job = { id: string; job_number: string; customer_name: string; description: string | null; release_at: string | null };
let jobs: Job[] = [];

const items = () => jobs.map((job) => ({
  id: `item-${job.id}`,
  job_id: job.id,
  name: `מוצר ${job.job_number}`,
  planned_quantity: 100,
  is_active: true,
  pipeline_preset_id: null,
  is_pipeline_locked: false,
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
}));

const steps = () => items().flatMap((item) => [STATION_A, STATION_B].map((stationId, index) => {
  const job = jobs.find((j) => j.id === item.job_id)!;
  return {
    id: `step-${item.id}-${index + 1}`,
    job_item_id: item.id,
    station_id: stationId,
    position: index + 1,
    is_terminal: index === 1,
    created_at: item.created_at,
    stations: { id: stationId, name: stationId, code: stationId },
    job_items: { ...item, jobs: { id: job.id, job_number: job.job_number, customer_name: job.customer_name, description: job.description } },
  };
}));

/** Minimal PostgREST-like builder: records filters, then answers from the fixture. */
function makeQuery(table: string) {
  const filters: Array<[string, string, unknown]> = [];
  let head = false;
  const chain: Record<string, unknown> = {};
  const add = (op: string) => (column: string, value: unknown) => { filters.push([op, column, value]); return chain; };
  chain.select = (_columns?: string, options?: { head?: boolean }) => { head = Boolean(options?.head); return chain; };
  chain.eq = add("eq");
  chain.in = add("in");
  chain.gte = add("gte");
  chain.gt = add("gt");
  chain.is = add("is");
  chain.or = () => chain;
  chain.order = () => chain;
  chain.limit = () => chain;
  type Row = Record<string, unknown>;
  const value = (row: Row, column: string) =>
    column.split(".").reduce<unknown>((acc, key) => (acc == null ? acc : (acc as Row)[key]), row);
  const rows = (): Row[] => {
    const source: Row[] =
      table === "jobs" ? jobs
      : table === "job_items" ? items().map((item) => ({ ...item, job_item_steps: steps().filter((step) => step.job_item_id === item.id) }))
      : table === "job_item_steps" ? steps()
      : table === "worker_stations" ? [{ worker_id: "worker-1", station_id: STATION_A }, { worker_id: "worker-1", station_id: STATION_B }]
      : [];
    return source.filter((row) => filters.every(([op, column, expected]) => {
      const actual = value(row, column);
      if (op === "eq") return actual === expected;
      if (op === "in") return (expected as unknown[]).includes(actual);
      if (op === "gte") return actual != null && String(actual) >= String(expected);
      if (op === "gt") return actual != null && String(actual) > String(expected);
      return true;
    }));
  };
  const result = () => {
    const data = rows();
    return { data: head ? null : data, count: data.length, error: null };
  };
  chain.maybeSingle = () => Promise.resolve({ ...result(), data: rows()[0] ?? null });
  chain.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => Promise.resolve(result()).then(resolve, reject);
  return chain;
}

beforeEach(() => {
  jobs = [
    { id: "J-NOW", job_number: "1001", customer_name: "הבימה", description: null, release_at: null },
    { id: "J-PAST", job_number: "1002", customer_name: "קאמרי", description: null, release_at: "2026-01-01T00:00:00Z" },
    { id: "J-LATER", job_number: "1003", customer_name: "גשר", description: null, release_at: tomorrowIso() },
  ];
  db.from = (table: string) => makeQuery(table);
});

describe("release cutoff (Asia/Jerusalem day)", () => {
  it("releases today and hides tomorrow", () => {
    const now = new Date("2026-12-09T10:00:00Z"); // 12:00 in Israel
    expect(releaseCutoff(now).toISOString()).toBe("2026-12-09T22:00:00.000Z");
    expect(isJobReleased(null, now)).toBe(true);
    expect(isJobReleased("2026-12-08T22:00:00Z", now)).toBe(true); // today, Israel midnight
    expect(isJobReleased("2026-12-09T22:00:00Z", now)).toBe(false); // tomorrow
  });

  it("uses the Israel day, not the UTC day, late in the evening", () => {
    const now = new Date("2026-12-09T22:30:00Z"); // 00:30 on 10 Dec in Israel
    expect(isJobReleased(releaseDateToInstant("2026-12-10"), now)).toBe(true);
    expect(isJobReleased(releaseDateToInstant("2026-12-11"), now)).toBe(false);
  });

  it("handles summer time", () => {
    expect(releaseDateToInstant("2026-07-01")).toBe("2026-06-30T21:00:00.000Z");
    expect(releaseDateToInstant("2026-12-01")).toBe("2026-11-30T22:00:00.000Z");
    expect(releaseCutoff(new Date("2026-03-27T21:30:00Z")).toISOString()).toBe("2026-03-28T21:00:00.000Z");
    expect(instantToReleaseDate("2026-06-30T21:00:00.000Z")).toBe("2026-07-01");
  });

  it("normalises admin input: empty, today or past = release now; future = that day", () => {
    const now = new Date("2026-12-09T10:00:00Z");
    expect(normalizeReleaseDate("", now)).toBeNull();
    expect(normalizeReleaseDate(null, now)).toBeNull();
    expect(normalizeReleaseDate("2026-12-09", now)).toBeNull();
    expect(normalizeReleaseDate("2026-11-01", now)).toBeNull();
    expect(normalizeReleaseDate("2026-12-10", now)).toBe("2026-12-09T22:00:00.000Z");
    expect(() => normalizeReleaseDate("10/12/2026", now)).toThrow("INVALID_RELEASE_DATE");
  });
});

describe("every worker data path hides scheduled jobs", () => {
  it("getAvailableJobsForStation", async () => {
    const result = await getAvailableJobsForStation(STATION_A);
    expect(result.map((job) => job.id).sort()).toEqual(["J-NOW", "J-PAST"]);
  });

  it("getJobItemsAtStation", async () => {
    const result = await getJobItemsAtStation(STATION_B);
    expect(result.map((item) => item.jobId).sort()).toEqual(["J-NOW", "J-PAST"]);
  });

  it("getJobItemCountsByStation", async () => {
    const counts = await getJobItemCountsByStation("worker-1");
    expect(counts.get(STATION_A)).toBe(2);
    expect(counts.get(STATION_B)).toBe(2);
  });

  it("getJobItemsForStationAndJob", async () => {
    expect(await getJobItemsForStationAndJob(STATION_A, "J-LATER")).toEqual([]);
    expect(await getJobItemsForStationAndJob(STATION_A, "J-NOW")).toHaveLength(1);
  });

  it("fetchJobItemsForStationSelection", async () => {
    expect(await fetchJobItemsForStationSelection("J-LATER", "worker-1")).toEqual([]);
    const items = await fetchJobItemsForStationSelection("J-PAST", "worker-1");
    expect(items[0].pipelineStations.map((s) => s.id)).toEqual([STATION_A, STATION_B]);
  });

  it("resolveJobItemForStation", async () => {
    expect(await resolveJobItemForStation("J-LATER", STATION_A)).toBeNull();
    expect((await resolveJobItemForStation("J-NOW", STATION_A))?.jobItem.job_id).toBe("J-NOW");
  });

  it("getJobAllowedStationIds", async () => {
    expect(await getJobAllowedStationIds("J-LATER")).toEqual([]);
    expect((await getJobAllowedStationIds("J-NOW")).sort()).toEqual([STATION_A, STATION_B]);
  });

  it("jobHasJobItems", async () => {
    expect(await jobHasJobItems("J-LATER")).toBe(false);
    expect(await jobHasJobItems("J-PAST")).toBe(true);
  });

  it("fetchJobItemsForJob hides scheduled jobs unless an admin asks for them", async () => {
    expect(await fetchJobItemsForJob("J-LATER")).toEqual([]);
    expect(await fetchJobItemsForJob("J-LATER", { includeScheduled: true })).toHaveLength(1);
    expect(await fetchJobItemsForJob("J-NOW")).toHaveLength(1);
  });

  it("shows the job at every route station once its date is today", async () => {
    jobs = jobs.map((job) => job.id === "J-LATER" ? { ...job, release_at: releaseDateToInstant(instantToReleaseDate(new Date())) } : job);
    for (const station of [STATION_A, STATION_B]) {
      const result = await getAvailableJobsForStation(station);
      expect(result.map((job) => job.id)).toContain("J-LATER");
    }
  });
});
