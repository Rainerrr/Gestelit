import { expect, it } from "vitest";
import { checkedUnit, joinBatch, type Header, type Detail } from "@/lib/data/purchase-archive";
import { priceSignals } from "@/lib/data/purchase-advisor";
import { projectLine } from "@/lib/data/purchase-ledger";
import { canUseAdminApi, canUseAiTool } from "@/lib/auth/portal-policy";
import { localPriceIndex } from "@/app/purchasing/imports/_components/import-data";
import { importEvidence, purchaseAdvisor } from "@/lib/ai/tools/purchase-advisor";

const h: Header = { yr: 2026, doc: 71, vendor: 115, base: 0, currency: "", total: 8168.16, d: "2026-04-10" };
const l: Detail = {
  yr: 2026,
  doc: 71,
  vendor: 115,
  id: 12,
  item: "y.500.070.100.050",
  label: "נייר",
  qty: 3.08,
  price: 850,
  currency: "$",
  fx: 3.12,
  amount: 8168.16,
};
it("uses the reconciled document amount once and preserves the original unit price", () => {
  const { rows } = joinBatch("invoices", { headers: [h], lines: [l] });
  expect(projectLine(rows[0])).toMatchObject({
    unit_price: 2652,
    currency: "ILS",
    source_price: 850,
    source_currency: "$",
    line_amount: 8168.16,
    unit: "טון (הערכה)",
  });
  expect(checkedUnit({ ...l, qty: 400000, price: 0, amount: 42000 })).toBe("גיליון (מחושב)");
  expect(checkedUnit({ ...l, fx: 1 })).toBeNull();
});
it("excludes ambiguous, wrong supplier and wrong year references", () => {
  const b = joinBatch("delivery", { headers: [h, h], lines: [l, { ...l, vendor: 1 }, { ...l, yr: 2025 }] });
  expect(b.unlinked).toBe(3);
  expect(b.rows).toHaveLength(0);
  expect(joinBatch("orders", { headers: [h], lines: [{ ...l, vendor: undefined }] }).rows).toHaveLength(1);
});
it("retains unknown currency if the document fails reconciliation or has an unknown basis", () => {
  for (const header of [
    { ...h, total: 1 },
    { ...h, currency: "EUR" },
  ]) {
    const b = joinBatch("invoices", { headers: [header], lines: [l] });
    expect(projectLine(b.rows[0])).toMatchObject({ currency: "UNKNOWN", unit_price: null });
  }
});
it("limits savings and rises to comparable recent prices with a known unit", () => {
  const invoice = (doc: number, vendor: number, d: string, amount: number, unit = "גליל") =>
    joinBatch("invoices", {
      headers: [{ ...h, doc, vendor, d, total: amount }],
      lines: [{ ...l, doc, vendor, qty: 10, amount, item: "R", unit }],
    }).rows[0];
  const rows = [
    invoice(3, 1, "2026-11-01", 120),
    invoice(2, 1, "2026-10-01", 100),
    invoice(1, 2, "2026-09-01", 99),
    invoice(4, 3, "2026-09-01", 1, ""),
    invoice(5, 4, "2025-01-01", 1),
  ];
  expect(priceSignals(rows).rises[0].risePercent).toBe(20);
  expect(priceSignals(rows).savings.map((x) => x.potentialILS)).toEqual([21]);
});
it("does not classify unknown origin as local", () => {
  expect(
    localPriceIndex([{ supplier_code: 1, amount: 100, tons: 1, currency: "ILS" }] as never, () => "unknown").size,
  ).toBe(0);
});
it("isolates purchasing from sales and prohibits writes to the advisor", async () => {
  for (const role of ["admin", "purchasing", "sales"] as const)
    expect(canUseAiTool(role, "get_purchase_advisor")).toBe(role !== "sales");
  for (const view of ["import-register", "purchase-alerts", "paper-imports"]) {
    const u = "https://example.org/api/admin/operations?view=" + view;
    expect(canUseAdminApi("purchasing", new Request(u))).toBe(true);
    expect(canUseAdminApi("sales", new Request(u))).toBe(false);
    expect(canUseAdminApi("purchasing", new Request(u, { method: "POST" }))).toBe(false);
  }
  await expect(purchaseAdvisor.run({ view: "orders" }, { role: "sales" })).rejects.toThrow("FORBIDDEN");
});

it("separates linked invoices from direct import spend in the AI evidence", () => {
  const a = importEvidence({
    orders: [{ document: 101 }],
    invoices: [
      { document: 41, direct: true, goodsILS: 50 },
      { document: 42, direct: false, goodsILS: 200, orderNumbers: [101] },
    ],
    directGoodsILS: 50,
    directInvoices: 1,
  } as Parameters<typeof importEvidence>[0]);
  expect(a.directGoodsILS).toBe(50);
  expect(a.directOverseasInvoices.map((i) => i.document)).toEqual([41]);
  expect(a.linkedForReviewOnly[0]).toMatchObject({ document: 42, orderNumbers: [101] });
  expect(a.linkedForReviewOnly[0]).not.toHaveProperty("goodsILS");
  expect(a).not.toHaveProperty("invoices");
});
