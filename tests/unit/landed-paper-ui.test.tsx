// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ImportFilesTab } from "@/app/admin/operations/_components/import-files-tab";
import { PaperTab } from "@/app/admin/operations/_components/paper-tab";

const TECHNICAL = /\b(mart_|bina_|stg_|rpc_|get_[a-z_]+|null|undefined|NaN)\b/;
const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("import files tab", () => {
  it("previews the per-ton landed cost with the deposit excluded", async () => {
    vi.stubGlobal("fetch", vi.fn(() =>
      json({ files: [], suppliers: [], defaults: [{ valid_from: "2000-01-01", port_release_pct: 4, freight_amount_ils: 2600, freight_basis_tons: 25 }] }),
    ));
    render(<ImportFilesTab />);
    await waitFor(() => expect(screen.getByText("עדיין אין תיקי ייבוא. פתחו תיק חדש כדי להתחיל.")).toBeTruthy());
    fireEvent.click(screen.getByText("תיק ייבוא חדש"));
    await waitFor(() => expect(screen.getByText(/ברירת מחדל בתוקף מ-/)).toBeTruthy());
    fireEvent.change(screen.getByLabelText("אסמכתא / מספר תיק"), { target: { value: "IMP-1" } });
    fireEvent.change(screen.getByLabelText("טונות בתיק"), { target: { value: "25" } });
    fireEvent.change(screen.getByLabelText("שער לש״ח (ברירת מחדל לשורות)"), { target: { value: "3.7" } });
    const amountInputs = () => screen.getAllByRole("spinbutton").filter((el) => el.closest("tbody"));
    fireEvent.change(amountInputs()[0], { target: { value: "17500" } });
    fireEvent.click(screen.getByText("+ פיקדון (מוחזר)"));
    const rows = screen.getAllByRole("row").filter((r) => within(r).queryByLabelText("פיקדון מוחזר"));
    fireEvent.change(within(rows[1]).getAllByRole("spinbutton")[0], { target: { value: "5700" } });
    const perTon = screen.getByText("עלות לטון").closest("tr")!;
    expect(perTon.textContent).toContain("2,798"); // 69,940 / 25 = 2,797.6
    expect(screen.getByText(/פיקדון שהוחרג מהעלות/).textContent).toContain("5,700");
    expect(document.body.textContent).not.toMatch(TECHNICAL);
  });
});

describe("paper tab", () => {
  it("labels a missing unit instead of showing 0", async () => {
    vi.stubGlobal("fetch", vi.fn(() =>
      json({
        from: "2022-01-01",
        to: "2026-12-09",
        paperTypeFilter: "",
        rows: [
          { paper_type: "כרומו מט", year: 2025, supplier_code: 1, supplier_name: "ספק א", unit: null, currency: "ILS", line_count: 2, invoice_count: 1, item_count: 1, amount: 50, quantity: null, weighted_unit_price: null, tons: null, unit_missing: true, unconfirmed_lines: 2, latest_sync: null },
          { paper_type: "כרומו מט", year: 2024, supplier_code: 1, supplier_name: "ספק א", unit: "טון", currency: "ILS", line_count: 1, invoice_count: 1, item_count: 1, amount: 6000, quantity: 2, weighted_unit_price: 3000, tons: 2, unit_missing: false, unconfirmed_lines: 1, latest_sync: null },
        ],
        rowsTruncated: false,
        items: [{ item_code: "P1", item_name: "כרומו מט 115", paper_type: "כרומו מט", gsm: 115, in_catalog: true, needs_confirmation: true, line_count: 3 }],
        paperTypes: ["כרומו מט"],
        latestSync: null,
        coverage: { invoiceLinesInRange: 10, paperLines: 3, missingUnitLines: 2, unknownCurrencyLines: 0, unconfirmedLines: 3, linesNotInCatalog: 0, catalogItems: 1, catalogConfirmedItems: 0 },
      }),
    ));
    render(<PaperTab />);
    await waitFor(() => expect(screen.getByText("כמה קנינו מכל סוג נייר בשנה")).toBeTruthy());
    const missingRow = screen.getAllByText("יחידה חסרה")[0].closest("tr")!;
    expect(within(missingRow).getAllByText("יחידה חסרה").length).toBe(3); // unit, quantity, unit price
    expect(missingRow.textContent).not.toMatch(/(^|\D)0(\D|$)/);
    expect(screen.getAllByText("לא ניתן לחשב").length).toBeGreaterThan(0);
    expect(screen.getByRole("img")).toBeTruthy(); // trend line
    expect(document.body.textContent).not.toMatch(TECHNICAL);
  });
});
