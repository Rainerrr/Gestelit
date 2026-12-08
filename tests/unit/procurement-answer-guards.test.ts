import { describe, expect, it } from "vitest";
import { applyProcurementAnswerGuards, ensureRangeOpening, mentionsOrders, procurementRangeFromResult, PURCHASE_ORDER_WARNING } from "@/lib/ai/procurement-answer-guards";

const ytd = { from: "2026-01-01", to: "2026-12-09", label: "1 בינואר 2026 עד 9 בדצמבר 2026", note: "טווח שנבחר בשאלה או במסך" };
describe("procurement answer guards", () => {
  it("prepends the queried range when the answer does not open with it", () => {
    const out = ensureRangeOpening("למינציה מט: 12 חשבוניות.", [ytd]);
    expect(out.startsWith("**טווח הנתונים: 1 בינואר 2026 עד 9 בדצמבר 2026**")).toBe(true);
    expect(out).toContain("למינציה מט: 12 חשבוניות.");
  });
  it("keeps an answer that already opens with the range", () => {
    const answer = "**1 בינואר 2026 עד 9 בדצמבר 2026**\n\nלמינציה מט: 12 חשבוניות.";
    expect(ensureRangeOpening(answer, [ytd])).toBe(answer);
    expect(ensureRangeOpening("בין 2026-01-01 ל-2026-12-09 נמצאו…", [ytd])).toBe("בין 2026-01-01 ל-2026-12-09 נמצאו…");
  });
  it("lists several distinct ranges once each", () => {
    const other = { ...ytd, from: "2024-12-09", label: "9 בדצמבר 2024 עד 9 בדצמבר 2026" };
    expect(ensureRangeOpening("תשובה", [ytd, ytd, other])).toMatch(/^\*\*טווחי הנתונים: 1 בינואר 2026 עד 9 בדצמבר 2026; 9 בדצמבר 2024 עד 9 בדצמבר 2026\*\*/);
  });
  it("reads the range only from procurement tool results", () => {
    expect(procurementRangeFromResult("get_procurement_analysis", { range: ytd })).toEqual(ytd);
    expect(procurementRangeFromResult("get_procurement_data_check", { range: ytd })).toEqual(ytd);
    expect(procurementRangeFromResult("search_bina_work_orders", { range: ytd })).toBeNull();
    expect(procurementRangeFromResult("get_procurement_analysis", { error: "INVALID_LITERAL_SEARCH" })).toBeNull();
  });
  it("warns when a purchasing-only answer talks about orders, not about work orders", () => {
    expect(mentionsOrders("הזמנות ישירות מנוי")).toBe(true);
    expect(mentionsOrders("הזמנה עבודה 28505")).toBe(false);
    const guarded = applyProcurementAnswerGuards({ answer: "**1 בינואר 2026** יש 4 הזמנות מנוי", couldNotVerify: [] }, { ranges: [ytd], toolNames: ["get_procurement_analysis"], purchasingOnly: true });
    expect(guarded.couldNotVerify).toEqual([PURCHASE_ORDER_WARNING]);
    const mixed = applyProcurementAnswerGuards({ answer: "1 בינואר 2026: הזמנות", couldNotVerify: [] }, { ranges: [ytd], toolNames: ["get_procurement_analysis", "search_bina_work_orders"], purchasingOnly: false });
    expect(mixed.couldNotVerify).toEqual([]);
  });
  it("leaves answers without procurement tools untouched", () => {
    const value = { answer: "אין צורך בטווח", couldNotVerify: [] };
    expect(applyProcurementAnswerGuards(value, { ranges: [], toolNames: [], purchasingOnly: true })).toBe(value);
  });
});
