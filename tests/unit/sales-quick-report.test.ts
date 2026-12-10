import { describe, expect, it } from "vitest";
import {
  applySalesQuickOutcome,
  getSalesQuickOutcome,
  SALES_QUICK_OUTCOMES,
} from "@/lib/sales/quick-outcomes";
import {
  defaultSalesContactOccurred,
  isSalesEventType,
  SALES_EVENT_TYPE_LABELS,
  validateSalesActivityPatch,
  validateSalesActivityPayload,
} from "@/lib/data/sales-log-utils";
import { israelMidnight, resolveSalesActivityPeriod } from "@/lib/sales/activity-period";
import { contactedThisMonth, israelMonthStart } from "@/lib/sales/monthly-contact";

describe("quick report presets (B1)", () => {
  it("has the six outcomes from the meeting, each a valid activity with a non-empty note", () => {
    expect(SALES_QUICK_OUTCOMES.map((outcome) => outcome.label)).toEqual(["דיברתי", "לא ענה", "נקבעה פגישה", "שלחתי הצעה", "סגרתי", "לא נסגר"]);
    for (const outcome of SALES_QUICK_OUTCOMES) {
      const filled = applySalesQuickOutcome({ raw_note: "" }, outcome.id);
      expect(validateSalesActivityPayload({ ...filled, salesperson: "רגב הילת", customer_name: "לקוח" })).toEqual([]);
      expect(filled.raw_note).toBe(outcome.default_note);
    }
  });
  it("sets type, status and contact_occurred", () => {
    expect(applySalesQuickOutcome({}, "no_answer")).toMatchObject({ event_type: "call", status: "follow_up", contact_occurred: false, quick_outcome: "no_answer" });
    expect(applySalesQuickOutcome({}, "won")).toMatchObject({ event_type: "sale", status: "won", contact_occurred: true });
    expect(getSalesQuickOutcome("quote_sent")?.event_type).toBe("email");
  });
  it("keeps what the rep filled in explicitly", () => {
    expect(applySalesQuickOutcome({ event_type: "meeting", raw_note: "פגישה טובה", contact_occurred: false, status: "" }, "talked"))
      .toMatchObject({ event_type: "meeting", raw_note: "פגישה טובה", contact_occurred: false, status: "open" });
  });
  it("ignores an empty preset and rejects an unknown one", () => {
    expect(applySalesQuickOutcome({ event_type: "call" }, "")).toEqual({ event_type: "call", quick_outcome: null });
    expect(() => applySalesQuickOutcome({}, "maybe")).toThrow("SALES_QUICK_OUTCOME_INVALID");
  });
});

describe("BINA קשרי לקוחות fields (B2)", () => {
  it("accepts the email type with a Hebrew label", () => {
    expect(isSalesEventType("email")).toBe(true);
    expect(SALES_EVENT_TYPE_LABELS.email).toBe("מייל");
    expect(SALES_EVENT_TYPE_LABELS.call).toBe("שיחה");
  });
  it("counts an email as contact unless the rep says otherwise", () => {
    expect(defaultSalesContactOccurred("email", null)).toBe(true);
    expect(defaultSalesContactOccurred("email", false)).toBe(false);
    expect(defaultSalesContactOccurred("lead", null)).toBeNull();
  });
  it("validates contact_reason length and type", () => {
    const base = { event_type: "call", salesperson: "a", customer_name: "b", raw_note: "c" };
    expect(validateSalesActivityPayload({ ...base, contact_reason: "הצעת מחיר" })).toEqual([]);
    expect(validateSalesActivityPayload({ ...base, contact_reason: "א".repeat(201) })).toContain("CONTACT_REASON_TOO_LONG");
    expect(validateSalesActivityPatch({ contact_reason: 5 })).toContain("INVALID_CONTACT_REASON");
  });
});

describe("activity report periods (A4)", () => {
  // 9 Dec 2026 14:00 Israel (UTC+2).
  const now = new Date("2026-12-09T12:00:00Z");
  it("uses Israel calendar days", () => {
    expect(resolveSalesActivityPeriod({ period: "today" }, now)).toEqual({
      preset: "today", fromDate: "2026-12-09", toDate: "2026-12-09",
      from: "2026-12-08T22:00:00.000Z", to: "2026-12-09T21:59:59.999Z",
    });
    expect(resolveSalesActivityPeriod({ period: "yesterday" }, now)).toMatchObject({ fromDate: "2026-12-08", toDate: "2026-12-08" });
  });
  it("counts today in week / month / 90 / year", () => {
    expect(resolveSalesActivityPeriod({ period: "week" }, now)).toMatchObject({ fromDate: "2026-12-03", toDate: "2026-12-09" });
    expect(resolveSalesActivityPeriod({ period: "month" }, now)).toMatchObject({ fromDate: "2026-11-10" });
    expect(resolveSalesActivityPeriod({ period: "90" }, now)).toMatchObject({ fromDate: "2026-09-11" });
    expect(resolveSalesActivityPeriod({ period: "year" }, now)).toMatchObject({ fromDate: "2025-12-10" });
  });
  it("handles a custom range across the summer-time change", () => {
    const range = resolveSalesActivityPeriod({ period: "custom", dateFrom: "2026-10-20", dateTo: "2026-10-30" }, now)!;
    expect(range.from).toBe("2026-10-19T21:00:00.000Z"); // summer, UTC+3
    expect(range.to).toBe("2026-10-30T21:59:59.999Z"); // winter, UTC+2
  });
  it("returns null without a period and rejects bad input", () => {
    expect(resolveSalesActivityPeriod({}, now)).toBeNull();
    expect(() => resolveSalesActivityPeriod({ period: "decade" }, now)).toThrow("SALES_PERIOD_INVALID");
    expect(() => resolveSalesActivityPeriod({ period: "custom", dateFrom: "2026-12-09", dateTo: "2026-12-01" }, now)).toThrow("SALES_PERIOD_INVALID");
    expect(() => resolveSalesActivityPeriod({ period: "custom" }, now)).toThrow("SALES_PERIOD_INVALID");
  });
});

describe("monthly contact (B2)", () => {
  const now = new Date("2026-12-09T12:00:00Z");
  it("is the Israel calendar month", () => {
    expect(israelMonthStart(now)).toBe("2026-12-01");
    expect(israelMonthStart(new Date("2026-11-30T22:30:00Z"))).toBe("2026-12-01");
    expect(new Date(israelMidnight("2026-12-01")).toISOString()).toBe("2026-11-30T22:00:00.000Z");
  });
  it("is true only for a contact since the 1st, Israel time", () => {
    expect(contactedThisMonth("2026-11-30T22:30:00Z", now)).toBe(true);
    expect(contactedThisMonth("2026-11-30T21:30:00Z", now)).toBe(false);
    expect(contactedThisMonth(null, now)).toBe(false);
    expect(contactedThisMonth("not a date", now)).toBe(false);
  });
});
