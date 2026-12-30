import { expect, it } from "vitest";
import { paperOrder, type PaperHeader } from "@/lib/data/paper-imports";
import { joinBatch } from "@/lib/data/purchase-archive";

const h: PaperHeader = {
  yr: 2026,
  vendor: 1,
  doc: 2,
  d: "2026-10-01",
  prices: [{ low: 80, high: 120, price: 840, currency: "USD" }],
};
const l = { yr: 2026, doc: 2, id: 1, item: "500.080.057.089", qty: 351500 };
const bill = { ...h, doc: 3, total: 37385.71, base: 0 };
const rows = joinBatch("invoices", {
  headers: [bill],
  lines: [
    {
      ...l,
      doc: 3,
      vendor: 1,
      item: "y." + l.item,
      qty: 14.265,
      price: 840,
      fx: 3.12,
      currency: "$",
      amount: 37385.712,
    },
  ],
}).rows;
const line = (item = l.item, qty = l.qty) =>
  joinBatch("orders", { headers: [h], lines: [{ ...l, item, qty }] }).rows[0];
it("uses the sheet dimensions and GSM, and invoices never determine completion", () => {
  const a = paperOrder(h, [line()], rows);
  expect(a).toMatchObject({
    status: "פתוחה",
    remainingTons: 14.265276,
    estimate: 11982.83,
    actualILS: 37385.71,
    completeMatch: true,
  });
  expect(a.lines[0]).toMatchObject({ price: 840, invoicedTons: 14.265, fx: 3.12 });
  expect(paperOrder(h, [line("Y." + l.item)], []).status).toBe("הושלמה");
  expect(paperOrder(h, [line("y." + l.item), line("500.070.100.050", 88000)], rows)).toMatchObject({
    status: "חלקית",
    remainingTons: 3.08,
    remainingEstimate: null,
    deltaILS: null,
  });
});
it("keeps confirmed tonnes, unknown small counts and ambiguous invoice rows separate", () => {
  const r = line("y.500.115.088.063", 25);
  expect(paperOrder({ ...h, doc: 26697, vendor: 623116 }, [r, r], []).tons).toBe(50);
  expect(paperOrder(h, [r], []).tons).toBeNull();
  expect(paperOrder(h, [line(), line()], rows).deltaILS).toBeNull();
  expect(paperOrder({ ...h, priceReview: true }, [line()], rows).estimate).toBeNull();
});
it("uses the SKU even when description dimensions conflict", () => {
  const r = line();
  r.l.label = "נייר 80 גרם 63*95";
  expect(paperOrder(h, [r], []).lines[0]).toMatchObject({
    conflict: true,
    length: 57,
    width: 89,
    gsm: 80,
    tons: 14.265276,
  });
});

it("reads dimensions from the code without a description including a Y replacing the family", () => {
  const item = line("y.300.100.070", 50000);
  expect(paperOrder(h, [item], []).lines[0]).toMatchObject({ length: 100, width: 70, gsm: 300, tons: 10.5 });
  expect(paperOrder(h, [line("y.310.300.066.095", 50000)], []).tons).toBe(9.405);
  const invalid = line("invalid");
  invalid.l.label = "נייר 80 גרם 57*89";
  expect(paperOrder(h, [invalid], []).tons).toBeNull();
});
