import { describe, expect, it } from "vitest";
import { dueTone, floorStateLabel, sortSalesJobs, type SalesJobRow } from "@/lib/sales/floor-state";
import { parseSalesJobSearch } from "@/lib/data/sales-jobs";
import { resolveSalesScope } from "@/lib/sales/scope";

const row = (patch: Partial<SalesJobRow>) => ({
  floor_state: "not_released", floor_station: null, completed_good: null, planned_quantity: null, ...patch,
}) as SalesJobRow;

describe("floor state labels (plan 1.2)", () => {
  it.each([
    [row({ floor_state: "in_production", floor_station: "כריכה", completed_good: 120, planned_quantity: 250 }), "בייצור בתחנה כריכה, 120/250"],
    [row({ floor_state: "in_production", floor_station: null, completed_good: 0, planned_quantity: null }), "בייצור"],
    [row({ floor_state: "released", floor_station: "דפוס", completed_good: 0, planned_quantity: 10 }), "שוחרר לרצפה, ממתין בתחנה דפוס"],
    [row({ floor_state: "released" }), "שוחרר לרצפה, טרם התחיל"],
    [row({ floor_state: "completed", completed_good: 40, planned_quantity: 40 }), "הושלם בייצור, 40/40"],
    [row({ floor_state: "shipped" }), "נשלח"],
    [row({ floor_state: "cancelled" }), "בוטל ב-BINA"],
    [row({ floor_state: "not_released" }), "לא שוחרר לרצפה"],
    [row({ floor_state: "something_new" }), "מצב לא ידוע"],
  ])("maps %o", (input, expected) => {
    expect(floorStateLabel(input)).toBe(expected);
  });

  it("never shows a technical code", () => {
    for (const state of ["not_released", "released", "in_production", "completed", "shipped", "cancelled", null]) {
      expect(floorStateLabel(row({ floor_state: state }))).not.toMatch(/[a-z_]{4,}/);
    }
  });

  it("uses a red dot for late and amber for due today", () => {
    expect(dueTone({ is_late: true, is_due_today: false })).toBe("late");
    expect(dueTone({ is_late: false, is_due_today: true })).toBe("today");
    expect(dueTone({ is_late: false, is_due_today: false })).toBeNull();
    expect(dueTone({ is_late: null, is_due_today: null })).toBeNull();
  });

  it("lists open jobs first, late before today before later", () => {
    const jobs = [
      { id: "closed", is_open: false, is_late: false, is_due_today: false, due_at: "2026-12-01T00:00:00Z", received_at: null },
      { id: "later", is_open: true, is_late: false, is_due_today: false, due_at: "2026-12-20T00:00:00Z", received_at: null },
      { id: "today", is_open: true, is_late: false, is_due_today: true, due_at: "2026-12-09T08:00:00Z", received_at: null },
      { id: "late", is_open: true, is_late: true, is_due_today: false, due_at: "2026-12-05T00:00:00Z", received_at: null },
      { id: "sooner", is_open: true, is_late: false, is_due_today: false, due_at: "2026-12-12T00:00:00Z", received_at: null },
    ];
    expect(sortSalesJobs(jobs).map((job) => job.id)).toEqual(["late", "today", "sooner", "later", "closed"]);
  });
});

describe("job search box", () => {
  it.each([
    ["91001", { kind: "order", workOrderId: 91001 }],
    [' פק"ע 91001 ', { kind: "order", workOrderId: 91001 }],
    ["פק״ע 4521", { kind: "order", workOrderId: 4521 }],
    ["הבימה", { kind: "name", text: "הבימה" }],
    ["12", { kind: "name", text: "12" }],
    ["a,b(c)%", { kind: "name", text: "a b c" }],
    ["   ", { kind: "none" }],
  ])("parses %j", (input, expected) => {
    expect(parseSalesJobSearch(input)).toEqual(expected);
  });
});

describe("sales scope (S2)", () => {
  it("keeps reps personal whatever they request", () => {
    expect(resolveSalesScope("team", false)).toBe("personal");
    expect(resolveSalesScope(undefined, false)).toBe("personal");
  });
  it("defaults managers to the whole team and lets them narrow", () => {
    expect(resolveSalesScope(undefined, true)).toBe("team");
    expect(resolveSalesScope(null, true)).toBe("team");
    expect(resolveSalesScope("team", true)).toBe("team");
    expect(resolveSalesScope("personal", true)).toBe("personal");
  });
});
