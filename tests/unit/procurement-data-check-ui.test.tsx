// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ProcurementDataCheckTable, measureLabel } from "@/app/admin/operations/_components/procurement-data-check";
import type { ProcurementCheckGrain } from "@/lib/data/operations";
afterEach(cleanup);

const unmapped = { status: "not_mapped" } as const;
const grains: ProcurementCheckGrain[] = [
  { grain: "supplier_invoice_line", grainLabel: "חשבונית ספק", sourceTables: ["HeshSapakRashi", "HeshSapakNigrar"], status: "synced", rows: 4210, undatedRows: 3, dateFilterApplied: true, searchApplied: "item_code_name_supplier", firstDate: "2026-01-04", lastDate: "2026-11-24", latestSync: "2026-12-09T08:16:00Z", recentWindowSample: true, knownGap: null,
    missing: { unit: { status: "measured", missing: 2989, total: 4210, pct: 71 }, quantity: { status: "measured", missing: 12, total: 4210, pct: 0.3 }, supplier: { status: "measured", missing: 0, total: 4210, pct: 0 }, date: { status: "measured", missing: 3, total: 4213, pct: 0.1 }, currency: { status: "measured", missing: 40, total: 4210, pct: 1 } } },
  { grain: "goods_receipt_line", grainLabel: "תעודת קליטה (שורות)", sourceTables: ["TovinNigrar"], status: "synced_unmapped", rows: 1626, undatedRows: null, dateFilterApplied: false, searchApplied: "not_applicable", firstDate: null, lastDate: null, latestSync: "2026-12-09T08:16:00Z", recentWindowSample: true, knownGap: "item, quantity, unit and receipt-header link columns not identified yet",
    missing: { unit: unmapped, quantity: unmapped, supplier: unmapped, date: unmapped, currency: unmapped } },
  { grain: "purchase_order_line", grainLabel: "הזמנת רכש", sourceTables: [], status: "not_synced", rows: null, undatedRows: null, dateFilterApplied: false, searchApplied: "not_applicable", firstDate: null, lastDate: null, latestSync: null, recentWindowSample: null, knownGap: "purchase-order tables are not synced from BINA yet",
    missing: { unit: unmapped, quantity: unmapped, supplier: unmapped, date: unmapped, currency: unmapped } },
];

describe("procurement data check card (R3)", () => {
  it("shows one row per grain with counts, missing %, Hebrew date ranges and coverage", () => {
    render(<ProcurementDataCheckTable check={{ from: "2026-01-01", to: "2026-12-09", search: "", grains }} />);
    expect(screen.getByText("חשבונית ספק")).toBeTruthy();
    expect(screen.getByText("4,210")).toBeTruthy();
    expect(screen.getByText("2,989 (71%)")).toBeTruthy();
    expect(screen.getByText("4 בינואר 2026 עד 24 בנובמבר 2026")).toBeTruthy();
    expect(screen.getAllByText("עמודה לא מזוהה").length).toBe(10);
    expect(screen.getByText("—", { selector: "bdi" })).toBeTruthy();
    expect(screen.getAllByText("מדגם אחרון בלבד").length).toBe(2);
  });
  it("never shows English technical names or gap text to the user", () => {
    const { container } = render(<ProcurementDataCheckTable check={{ from: "2026-01-01", to: "2026-12-09", search: "", grains }} />);
    const text = container.textContent ?? "";
    for (const technical of ["TovinNigrar", "HeshSapak", "not_mapped", "supplier_invoice_line", "not identified", "synced"]) expect(text).not.toContain(technical);
  });
  it("formats measures", () => {
    expect(measureLabel({ status: "not_on_grain" })).toBe("לא רלוונטי");
    expect(measureLabel({ status: "measured", missing: 0, total: 0, pct: null })).toBe("אין שורות");
  });
});
