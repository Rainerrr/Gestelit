import { describe, expect, it } from "vitest";
import {
  isQuoteReminderDue,
  isQuoteStale,
  quoteDaysWaiting,
  quoteWinRate,
  type QuoteCadenceInput,
} from "@/lib/sales/quote-cadence";
import { cleanSalesQuoteInput, salesQuotePatch, summarizeTeamQuotes, type SalesQuote } from "@/lib/data/sales-quotes";
import { addDays, daysBetween, israelDate, monthStart } from "@/lib/sales/dates";

const TODAY = "2026-12-09";
const quote = (patch: Partial<QuoteCadenceInput> = {}): QuoteCadenceInput => ({
  status: "sent", sent_on: "2026-12-07", status_changed_at: "2026-12-07T09:00:00Z", snooze_until: null, last_reminded_on: null, ...patch,
});

describe("Israel calendar dates", () => {
  it("rolls over at Israel midnight, not UTC midnight", () => {
    expect(israelDate(new Date("2026-12-08T22:30:00Z"))).toBe("2026-12-09");
    expect(israelDate(new Date("2026-06-30T21:30:00Z"))).toBe("2026-07-01");
    expect(israelDate(new Date("2026-12-08T21:30:00Z"))).toBe("2026-12-08");
  });
  it("counts whole days and months", () => {
    expect(daysBetween("2026-12-07", TODAY)).toBe(2);
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(monthStart("2026-11", "2026-12")).toBe("2026-11-01");
    expect(monthStart(null, "2026-12")).toBe("2026-12-01");
    expect(monthStart("2026-13", "2026-12")).toBeNull();
  });
});

describe("quote cadence (Q4 default: after 2 days, then every 3 days)", () => {
  it("is not stale before 2 days", () => {
    expect(isQuoteStale(quote({ sent_on: "2026-12-08", status_changed_at: "2026-12-08T09:00:00Z" }), TODAY)).toBe(false);
    expect(isQuoteStale(quote({ sent_on: TODAY, status_changed_at: `${TODAY}T09:00:00Z` }), TODAY)).toBe(false);
  });
  it("reminds on day 2, then on days 5, 8 ...", () => {
    expect(isQuoteReminderDue(quote(), TODAY)).toBe(true);
    expect(isQuoteReminderDue(quote({ last_reminded_on: TODAY }), TODAY)).toBe(false);
    expect(isQuoteReminderDue(quote({ last_reminded_on: "2026-12-07" }), TODAY)).toBe(false);
    expect(isQuoteReminderDue(quote({ last_reminded_on: "2026-12-06" }), TODAY)).toBe(true);
  });
  it("a quote typed in today with a send date 2 days ago is due this morning", () => {
    expect(quoteDaysWaiting(quote({ sent_on: "2026-12-07", status_changed_at: "2026-12-07T09:00:00Z" }), TODAY)).toBe(2);
  });
  it("a reopened quote waits from the reopen date", () => {
    expect(isQuoteStale(quote({ sent_on: "2026-11-01", status_changed_at: "2026-12-08T10:00:00Z" }), TODAY)).toBe(false);
  });
  it("stops once a status is set, and while snoozed", () => {
    expect(isQuoteReminderDue(quote({ status: "won" }), TODAY)).toBe(false);
    expect(isQuoteReminderDue(quote({ status: "lost" }), TODAY)).toBe(false);
    expect(isQuoteReminderDue(quote({ snooze_until: "2026-12-10" }), TODAY)).toBe(false);
    expect(isQuoteReminderDue(quote({ snooze_until: TODAY }), TODAY)).toBe(true);
  });
  it("snooze sets two days and clears the last reminder; won/lost record the change", () => {
    const now = new Date("2026-12-09T08:00:00Z");
    expect(salesQuotePatch({ action: "snooze" }, now, TODAY)).toEqual({ snooze_until: "2026-12-11", last_reminded_on: null });
    expect(salesQuotePatch({ action: "won" }, now, TODAY)).toMatchObject({ status: "won", status_changed_at: now.toISOString() });
    expect(salesQuotePatch({ action: "lost", reason: "מחיר" }, now, TODAY)).toMatchObject({ status: "lost", lost_reason: "מחיר" });
  });
  it("reopen (undo) restores the previous waiting clock, never a future one", () => {
    const now = new Date("2026-12-09T08:00:00Z");
    expect(salesQuotePatch({ action: "reopen", since: "2026-12-01T09:00:00.000Z" }, now, TODAY))
      .toEqual({ status: "sent", status_changed_at: "2026-12-01T09:00:00.000Z", snooze_until: null, lost_reason: null, last_reminded_on: null });
    expect(salesQuotePatch({ action: "reopen", since: "2026-12-20T09:00:00.000Z" }, now, TODAY)).toMatchObject({ status_changed_at: now.toISOString() });
    expect(salesQuotePatch({ action: "reopen" }, now, TODAY)).toMatchObject({ status_changed_at: now.toISOString() });
  });
  it("win rate is won / (won + lost)", () => {
    expect(quoteWinRate(0, 0)).toBeNull();
    expect(quoteWinRate(1, 2)).toBe(33.3);
    expect(quoteWinRate(3, 1)).toBe(75);
  });
});

describe("quick quote entry validation", () => {
  it("defaults the date to today and the currency to ILS", () => {
    expect(cleanSalesQuoteInput({ customer_code: "9001", amount: "1200" }, TODAY)).toMatchObject({
      customer_code: 9001, amount: 1200, currency: "ILS", sent_on: TODAY,
    });
  });
  it.each([
    [{ sent_on: "2026-12-10" }, "SALES_QUOTE_DATE_INVALID"],
    [{ sent_on: "2025-01-01" }, "SALES_QUOTE_DATE_INVALID"],
    [{ sent_on: "09/12/2026" }, "SALES_QUOTE_DATE_INVALID"],
    [{ amount: -5 }, "SALES_QUOTE_AMOUNT_INVALID"],
    [{ currency: "₪" }, "SALES_QUOTE_CURRENCY_INVALID"],
  ])("rejects %j", (input, code) => {
    expect(() => cleanSalesQuoteInput(input, TODAY)).toThrow(code);
  });
});

describe("15 synthetic quotes across 5 reps (V1.8)", () => {
  const reps = ["r1", "r2", "r3", "r4", "r5"];
  const offsets = [0, 1, 2, 3, 6]; // days since sending
  const rows: SalesQuote[] = [];
  reps.forEach((rep, r) => {
    for (let i = 0; i < 3; i++) {
      const sent = addDays(TODAY, -offsets[(r + i) % offsets.length]);
      rows.push({
        id: `${rep}-${i}`, sales_user_id: rep, client_ref: `bina:${r}${i}`, customer_code: null, customer_name: `לקוח ${r}${i}`,
        quote_no: `Q${r}${i}`, description: null, amount: 1000, currency: "ILS", sent_on: sent, status: i === 2 && r === 0 ? "won" : "sent",
        status_changed_at: `${sent}T09:00:00Z`, lost_reason: null, snooze_until: null, last_reminded_on: null, note: null, source: "manual",
        created_at: `${TODAY}T07:00:00Z`,
      });
    }
  });

  it("each rep's stale list equals the rule (sent, unchanged >= 2 days)", () => {
    const names = new Map(reps.map((rep) => [rep, `נציג ${rep}`]));
    const { stale, reps: summary } = summarizeTeamQuotes(rows, names, TODAY);
    const expected = new Map(reps.map((rep) => [rep, rows.filter((row) => row.sales_user_id === rep && row.status === "sent" && daysBetween(row.sent_on, TODAY) >= 2).length]));
    for (const rep of summary) expect(rep.stale).toBe(expected.get(rep.sales_user_id));
    expect(stale.length).toBe([...expected.values()].reduce((sum, value) => sum + value, 0));
    expect(stale.every((row) => row.owner_name?.startsWith("נציג"))).toBe(true);
    const r1 = summary.find((rep) => rep.sales_user_id === "r1")!;
    expect(r1).toMatchObject({ won: 1, lost: 0, win_rate: 100 });
  });

  it("a quote marked won leaves the stale list", () => {
    const target = rows.find((row) => row.sales_user_id === "r2" && daysBetween(row.sent_on, TODAY) >= 2)!;
    const before = summarizeTeamQuotes(rows, new Map(), TODAY).stale.length;
    const after = summarizeTeamQuotes(rows.map((row) => row.id === target.id ? { ...row, status: "won" as const } : row), new Map(), TODAY);
    expect(after.stale.length).toBe(before - 1);
    expect(after.stale.some((row) => row.id === target.id)).toBe(false);
  });
});
