import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Production round-1 fixes (admin UX spec §5.4/§5.5, R14):
 *  - GET /api/admin/stations/[id] exists (read-only; the shift page reads reasons + rated speed with it).
 *  - GET /api/admin/dashboard/status-events?sessionIds= replaces the POST read on page view.
 *  - One derivation of a shift's good/scrap (pickSessionTotals) for the session page and the lists.
 *  - routeDisplay: the jobs board export and phone row name the station the RouteTrack shows.
 */
const mocks = vi.hoisted(() => ({
  requireAdminPassword: vi.fn(),
  fetchStationById: vi.fn(),
  fetchStatusEventsBySessionIds: vi.fn(),
}));

vi.mock("@/lib/auth/permissions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/permissions")>()),
  requireAdminPassword: mocks.requireAdminPassword,
}));
vi.mock("@/lib/data/admin-management", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/data/admin-management")>()),
  fetchStationById: mocks.fetchStationById,
}));
vi.mock("@/lib/data/admin-dashboard", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/data/admin-dashboard")>()),
  fetchStatusEventsBySessionIds: mocks.fetchStatusEventsBySessionIds,
}));

import { NextRequest } from "next/server";
import { GET as getStation } from "@/app/api/admin/stations/[id]/route";
import { GET as getStatusEvents } from "@/app/api/admin/dashboard/status-events/route";
import { ForbiddenError } from "@/lib/auth/permissions";
import { pickSessionTotals } from "@/lib/data/admin-dashboard";
import { routeDisplay } from "@/app/admin/jobs/_components/floor-data";

const params = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAdminPassword.mockResolvedValue({ user: { portal_role: "admin" } });
});

describe("GET /api/admin/stations/[id]", () => {
  it("returns the station for an admin", async () => {
    mocks.fetchStationById.mockResolvedValue({ id: "st-1", rated_units_per_hour: 2000, station_reasons: [] });
    const response = await getStation(new NextRequest("http://local/api/admin/stations/st-1"), params("st-1"));
    expect(response.status).toBe(200);
    expect((await response.json()).station.rated_units_per_hour).toBe(2000);
    expect(mocks.fetchStationById).toHaveBeenCalledWith("st-1");
  });

  it("refuses a non-admin role and never reads", async () => {
    mocks.requireAdminPassword.mockRejectedValue(new ForbiddenError("Module access denied"));
    const response = await getStation(new NextRequest("http://local/api/admin/stations/st-1"), params("st-1"));
    expect(response.status).toBe(403);
    expect(mocks.fetchStationById).not.toHaveBeenCalled();
  });
});

describe("GET /api/admin/dashboard/status-events", () => {
  it("reads events for the listed sessions", async () => {
    mocks.fetchStatusEventsBySessionIds.mockResolvedValue([{ id: "e1" }]);
    const response = await getStatusEvents(new Request("http://local/api/admin/dashboard/status-events?sessionIds=a,b"));
    expect(response.status).toBe(200);
    expect(mocks.fetchStatusEventsBySessionIds).toHaveBeenCalledWith(["a", "b"]);
    expect((await response.json()).events).toHaveLength(1);
  });

  it("400s without session ids", async () => {
    const response = await getStatusEvents(new Request("http://local/api/admin/dashboard/status-events"));
    expect(response.status).toBe(400);
    expect(mocks.fetchStatusEventsBySessionIds).not.toHaveBeenCalled();
  });

  it("refuses a non-admin role", async () => {
    mocks.requireAdminPassword.mockRejectedValue(new ForbiddenError("Module access denied"));
    const response = await getStatusEvents(new Request("http://local/api/admin/dashboard/status-events?sessionIds=a"));
    expect(response.status).toBe(403);
    expect(mocks.fetchStatusEventsBySessionIds).not.toHaveBeenCalled();
  });
});

describe("pickSessionTotals", () => {
  const periods = [{ quantityGood: 10, quantityScrap: 1 }];
  it("uses the sum of all status events (the view) when present", () => {
    expect(pickSessionTotals({ total_good: 700, total_scrap: 0 }, [])).toEqual({ totalGood: 700, totalScrap: 0 });
    expect(pickSessionTotals({ total_good: 12, total_scrap: 2 }, periods)).toEqual({ totalGood: 12, totalScrap: 2 });
  });
  it("falls back to the production periods without a view row", () => {
    expect(pickSessionTotals(null, periods)).toEqual({ totalGood: 10, totalScrap: 1 });
  });
});

describe("routeDisplay", () => {
  it("names the next station before anything is reported, like RouteTrack", () => {
    const route = [{ name: "דפוס דיגיטלי", state: "pending" as const }, { name: "חיתוך", state: "pending" as const }];
    expect(routeDisplay(route)).toEqual({ station: "דפוס דיגיטלי", position: "0/2" });
  });
  it("names the current station and its position", () => {
    const route = [{ name: "דפוס", state: "done" as const }, { name: "למינציה", state: "current" as const }, { name: "חיתוך", state: "pending" as const }];
    expect(routeDisplay(route)).toEqual({ station: "למינציה", position: "2/3" });
  });
  it("reads הושלם when every step is done, and nothing for no route", () => {
    expect(routeDisplay([{ name: "חיתוך", state: "done" as const }])).toEqual({ station: "הושלם", position: "1/1" });
    expect(routeDisplay([])).toEqual({ station: null, position: null });
  });
});
