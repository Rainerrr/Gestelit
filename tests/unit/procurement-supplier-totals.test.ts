import { describe, expect, it } from "vitest";
import { invoiceCount, supplierAggTotals, suppliersFromLines, suppliersFromServer, type ProcurementLine, type ServerSupplierRow } from "@/lib/procurement/ledger";
import { procurementFreshnessText } from "@/lib/procurement/export";

// Invoice 3104 has an ILS line and a USD line: the server roll-up (one row per supplier AND currency) holds it twice.
const line = (invoice: number, currency: string, amount: number, at = "2026-01-13T08:00:00Z"): ProcurementLine => ({
  invoice_at: at, invoice_no: invoice, supplier_code: 5004, supplier_name: "אחים שחר", item_code: "X", item_name: "נייר",
  unit: "ק\"ג", quantity: 1, unit_price: amount, line_amount: amount, currency,
});
const lines = [line(3104, "ILS", 4338), line(3104, "USD", 2689.5), line(3110, "ILS", 8529.5, "2026-10-30T08:00:00Z")];
const server: ServerSupplierRow[] = [
  { supplier_code: 5004, supplier_name: "אחים שחר", supplier_role: "raw_material", origin_region: "local", currency: "ILS", invoice_count: 2, line_count: 2, line_amount: 12867.5 },
  { supplier_code: 5004, supplier_name: "אחים שחר", supplier_role: "raw_material", origin_region: "local", currency: "USD", invoice_count: 1, line_count: 1, line_amount: 2689.5 },
];

describe("supplier roll-ups reconcile with the ledger (admin spec §5.12, §5.15)", () => {
  it("counts an invoice in two currencies once when the lines are complete", () => {
    const [row] = suppliersFromServer(server, lines, { linesComplete: true });
    expect(row.invoices).toBe(2);
    expect(row.invoices).toBe(invoiceCount(lines));
    expect(row.invoices).toBe(suppliersFromLines(lines, () => null, () => null)[0].invoices);
    expect(row.lines).toBe(3);
  });

  it("falls back to the per-currency sum when the lines are truncated", () => {
    expect(suppliersFromServer(server, lines.slice(0, 1))[0].invoices).toBe(3);
  });

  it("lists every currency in the totals row, never added together", () => {
    const rows = suppliersFromServer(server, lines, { linesComplete: true });
    expect(supplierAggTotals(rows)).toEqual([{ currency: "ILS", amount: 12867.5 }, { currency: "USD", amount: 2689.5 }]);
  });

  it("formats the BINA freshness for the פרטים sheet in Israel time", () => {
    expect(procurementFreshnessText("2026-12-09T18:52:03Z")).toBe("9.12.2026 20:52");
    expect(procurementFreshnessText(null)).toBeNull();
    expect(procurementFreshnessText("not a date")).toBeNull();
  });
});
