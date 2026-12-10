import { describe, expect, it } from "vitest";
import { dueState, isDueSoon, isPastDue, parseWeeklyFilter, releasesInWeek } from "@/app/admin/_components/home/weekly-data";

const TODAY = "2026-12-10"; // Thursday

describe("השבוע: delivery state of incoming orders", () => {
  it("'לאספקה תוך 7 ימים' counts only open orders due today..+7; past-due open orders are late", () => {
    expect(dueState({ due: "2026-12-10", status: "בייצור" }, TODAY)).toBe("soon");
    expect(dueState({ due: "2026-12-17", status: "בייצור" }, TODAY)).toBe("soon");
    expect(dueState({ due: "2026-12-18", status: "בייצור" }, TODAY)).toBeNull();
    expect(dueState({ due: "2026-12-04", status: "בייצור" }, TODAY)).toBe("late");
    expect(isDueSoon({ due: "2026-12-04", status: "בייצור" }, TODAY)).toBe(false);
    expect(isPastDue({ due: "2026-12-04", status: "בייצור" }, TODAY)).toBe(true);
    expect(dueState({ due: null }, TODAY)).toBeNull();
  });

  it("shipped and cancelled orders are neither due soon nor late", () => {
    for (const status of ["17 . נשלח", "מבוטלת", "בוטל", "הושלם"]) {
      expect(dueState({ due: "2026-12-12", status }, TODAY)).toBeNull();
      expect(dueState({ due: "2026-12-01", status }, TODAY)).toBeNull();
    }
  });

  it("the figure equals the toned rows: one count per state over the same list", () => {
    const orders = [
      { due: "2026-12-11", status: "בייצור" },
      { due: "2026-12-12", status: "17 . נשלח" },
      { due: "2026-12-04", status: "בייצור" },
      { due: "2026-12-13", status: "מבוטלת" },
      { due: "2026-12-30", status: "בייצור" },
    ];
    expect(orders.filter((order) => isDueSoon(order, TODAY))).toHaveLength(1);
    expect(orders.filter((order) => isPastDue(order, TODAY))).toHaveLength(1);
    expect(parseWeeklyFilter("late")).toBe("late");
  });

  it("counts releases to the floor on Israel days within the compared days", () => {
    const released = ["2026-12-06T08:00:00Z", "2026-12-08T21:30:00Z", "2026-12-12T10:00:00Z", null, "2026-12-05T21:59:00Z"];
    // 5.12 21:59Z is 23:59 on Saturday in Israel (previous week); 8.12 21:30Z is 23:30 on Tuesday.
    expect(releasesInWeek(released, "2026-12-06", 5)).toBe(2);
    expect(releasesInWeek(released, "2026-12-06", 7)).toBe(3);
  });
});
