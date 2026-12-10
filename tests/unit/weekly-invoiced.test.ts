import { describe, expect, it } from "vitest";
import { invoicedInWeek } from "@/app/admin/_components/home/weekly-data";

describe("השבוע: invoiced ₪ in the week (spec §5.3)", () => {
  const docs = [
    { document_at: "2026-11-29T08:00:00Z", total_amount: 1000.4, currency_group: "ILS", date_quality: "valid" },
    // 23:30 UTC on 1.12 is already 2.12 in Israel: day 4 of the week.
    { document_at: "2026-12-01T23:30:00Z", total_amount: "500", currency_group: "ILS", date_quality: "valid" },
    { document_at: "2026-11-30", total_amount: 250, currency_group: null, date_quality: null },
    { document_at: "2026-11-30T09:00:00Z", total_amount: 9999, currency_group: "USD", date_quality: "valid" },
    { document_at: "2026-11-30T09:00:00Z", total_amount: 7777, currency_group: "ILS", date_quality: "suspicious" },
    { document_at: "2026-12-06T09:00:00Z", total_amount: 3000, currency_group: "ILS", date_quality: "valid" },
    { document_at: null, total_amount: 40, currency_group: "ILS", date_quality: "valid" },
  ];

  it("sums shekel invoices with a valid date in the first N Israel days of the week", () => {
    expect(invoicedInWeek(docs, "2026-11-29", 7)).toEqual({ amount: 1750, count: 3 });
    expect(invoicedInWeek(docs, "2026-11-29", 3)).toEqual({ amount: 1250, count: 2 });
    expect(invoicedInWeek(docs, "2026-12-06", 1)).toEqual({ amount: 3000, count: 1 });
    expect(invoicedInWeek([], "2026-12-06", 7)).toEqual({ amount: 0, count: 0 });
  });
});
