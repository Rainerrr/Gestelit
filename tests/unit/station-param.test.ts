import { describe, expect, it } from "vitest";
import {
  matchStationByCode,
  parseStationParam,
  readStationParam,
  resolveStationDeepLink,
  stationLoginPath,
  stationLoginUrl,
  stationPagePath,
} from "@/lib/worker/station-param";

const station = (id: string, code: string, occupancy = { isOccupied: false, isGracePeriod: false }) => ({
  id,
  code,
  name: `תחנה ${code}`,
  occupancy,
});

describe("parseStationParam", () => {
  it("trims a valid code", () => {
    expect(parseStationParam("  CUT-01 ")).toBe("CUT-01");
  });

  it("rejects missing, empty, overlong and control-character codes", () => {
    expect(parseStationParam(null)).toBeNull();
    expect(parseStationParam(undefined)).toBeNull();
    expect(parseStationParam("   ")).toBeNull();
    expect(parseStationParam("x".repeat(65))).toBeNull();
    expect(parseStationParam("CUT\n01")).toBeNull();
  });

  it("keeps Hebrew codes", () => {
    expect(parseStationParam("חיתוך-1")).toBe("חיתוך-1");
  });
});

describe("readStationParam", () => {
  it("reads and decodes ?station= from a query string", () => {
    expect(readStationParam("?station=CUT-01")).toBe("CUT-01");
    expect(readStationParam("?lang=he&station=PR%2001")).toBe("PR 01");
    expect(readStationParam(`?station=${encodeURIComponent("חיתוך-1")}`)).toBe("חיתוך-1");
  });

  it("returns null when the parameter is absent or blank", () => {
    expect(readStationParam("")).toBeNull();
    expect(readStationParam(null)).toBeNull();
    expect(readStationParam("?other=1")).toBeNull();
    expect(readStationParam("?station=")).toBeNull();
  });
});

describe("matchStationByCode", () => {
  const stations = [station("a", "CUT-01"), station("b", "PR-02"), station("c", "pr-03"), station("d", "PR-03")];

  it("prefers an exact match", () => {
    expect(matchStationByCode("PR-03", stations)?.id).toBe("d");
  });

  it("falls back to a single case-insensitive match", () => {
    expect(matchStationByCode("cut-01", stations)?.id).toBe("a");
  });

  it("ignores unknown and ambiguous codes", () => {
    expect(matchStationByCode("NOPE", stations)).toBeNull();
    expect(matchStationByCode("Pr-03", stations)).toBeNull();
    expect(matchStationByCode(null, stations)).toBeNull();
  });
});

describe("resolveStationDeepLink", () => {
  const free = station("a", "CUT-01");
  const busy = station("b", "PR-02", { isOccupied: true, isGracePeriod: false });
  const grace = station("c", "FOLD-03", { isOccupied: true, isGracePeriod: true });
  const stations = [free, busy, grace];
  const counts = { a: 2, b: 1, c: 3 };

  it("jumps to a free assigned station with work", () => {
    expect(resolveStationDeepLink("CUT-01", stations, counts)).toEqual({ kind: "jump", station: free });
    expect(resolveStationDeepLink("FOLD-03", stations, counts)).toEqual({ kind: "jump", station: grace });
  });

  it("reports an occupied station instead of jumping", () => {
    expect(resolveStationDeepLink("PR-02", stations, counts)).toEqual({ kind: "occupied", station: busy });
  });

  it("reports a station without work", () => {
    expect(resolveStationDeepLink("CUT-01", stations, { a: 0 })).toEqual({ kind: "no_jobs", station: free });
  });

  it("ignores codes outside the worker's stations", () => {
    expect(resolveStationDeepLink("UNKNOWN", stations, counts)).toEqual({ kind: "ignore" });
    expect(resolveStationDeepLink(null, stations, counts)).toEqual({ kind: "ignore" });
  });
});

describe("station paths", () => {
  it("builds the poster and post-login paths with an encoded code", () => {
    expect(stationLoginPath("PR 01")).toBe("/login?station=PR%2001");
    expect(stationPagePath("CUT-01")).toBe("/station?station=CUT-01");
    expect(stationPagePath(null)).toBe("/station");
    expect(stationLoginUrl("https://gestelit.example/", "CUT-01")).toBe("https://gestelit.example/login?station=CUT-01");
  });
});
