// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const nav = vi.hoisted(() => ({ search: "", pathname: "/purchasing", replace: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ replace: nav.replace, push: nav.push }),
  useSearchParams: () => new URLSearchParams(nav.search),
}));
vi.mock("@/contexts/PortalContext", () => ({
  usePortal: () => ({ user: { id: "u2", portal_role: "purchasing", session_version: 1, full_name: "הילה", email: "hila@example.test" }, loading: false, error: false }),
}));

import { ProcurementLedger } from "@/app/purchasing/_components/procurement-ledger";
import { PaperBoard } from "@/app/purchasing/paper/_components/paper-board";
import { ImportFileEditor } from "@/app/purchasing/imports/_components/import-file-editor";
import { matchLines, quarterPivot, quarterInputsFromLines, quartersInRange, type ProcurementLine } from "@/lib/procurement/ledger";

const TECHNICAL = /\b(mart_|bina_|stg_|rpc_|get_[a-z_]+|null|undefined|NaN|raw_material|subcontractor)\b/;
const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));

beforeEach(() => {
  window.matchMedia = vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  nav.search = "";
  nav.pathname = "/purchasing";
});

const lamination: ProcurementLine = {
  invoice_at: "2026-11-03T08:00:00Z", invoice_no: 91011, supplier_code: 7001, supplier_name: "נוי למינציה", item_code: "LAM-32",
  item_name: "למינציה מט 32 מיקרון", unit: "מטר", quantity: 5000, unit_price: 0.66, line_amount: 3300, currency: "ILS",
};
const cardboard: ProcurementLine = {
  invoice_at: "2026-10-20T08:00:00Z", invoice_no: 91002, supplier_code: 7001, supplier_name: "נוי למינציה", item_code: "BRD-350",
  item_name: "קרטון 350 גרם", unit: null, quantity: 200, unit_price: 2.5, line_amount: 500, currency: "ILS",
};
const report = {
  from: "2026-01-01", to: "2026-12-09", sourceRows: 2, invoiceCount: 2, latestSync: "2026-12-09T18:52:00Z",
  quarters: [], items: [], itemSuppliers: [],
  suppliers: [{ supplier_code: 7001, supplier_name: "נוי למינציה", supplier_role: null, origin_region: null, currency: "ILS", invoice_count: 2, line_count: 2, line_amount: 3800 }],
  coverage: { unknownUnitLines: 1, unknownCurrencyLines: 0, unassignedRoleSuppliers: 1 },
  appliedFilters: { search: "למינציה" },
  invoiceLines: { lines: [lamination, cardboard], total_count: 2, truncated: false },
};
const stubFetch = () => vi.stubGlobal("fetch", vi.fn((url: string) => {
  if (url.startsWith("/api/admin/supplier-roles")) return json({ roles: [] });
  if(url.includes('view=purchase-alerts')) {
    const params=new URL(url,'https://example.org').searchParams;
    return json({range:{from:params.get("from"),to:params.get("to")},synced:"2026-12-30",counts:{rises:0,savings:0,stock:0,overruns:0},rises:[],savings:[],overruns:[],lowStock:[],importFiles:0})
  }
  return json(report);
}));

describe("רכש ledger (spec §5.12, §4.7)", () => {
  it("searching by item leaves out a line that matched only the supplier name", async () => {
    stubFetch();
    nav.search = "q=למינציה";
    render(<ProcurementLedger />);
    await waitFor(() => expect(screen.getAllByText("למינציה מט 32 מיקרון").length).toBeGreaterThan(0));
    expect(screen.queryAllByText("קרטון 350 גרם")).toHaveLength(0);
    expect(screen.getByText(/שורות נוספות תואמות רק את שם הספק/)).toBeTruthy();
    // ₪ figure and exact money, no "K"
    expect(document.body.textContent).toContain("3,300");
    expect(document.body.textContent).not.toMatch(/\dK/);
    expect(document.body.textContent).not.toMatch(TECHNICAL);
    // the lines request asks for lines on landing too
    expect(String((fetch as unknown as { mock: { calls: string[][] } }).mock.calls.find(([url]) => url.includes("view=procurement"))?.[0])).toContain("lines=1");
  });

  it("search in 'הכל' keeps the supplier-name match and marks it", async () => {
    stubFetch();
    nav.search = "q=למינציה&in=all";
    render(<ProcurementLedger />);
    await waitFor(() => expect(screen.getAllByText("קרטון 350 גרם").length).toBeGreaterThan(0));
    expect(screen.getAllByText("התאמה לפי ספק").length).toBeGreaterThan(0);
    // the missing unit is an exception word ("חסרה" under the header יחידה, "ללא יחידה" in its tooltip), never "0" or empty
    expect(screen.getAllByTitle("ללא יחידה").length).toBeGreaterThan(0);
    const table = screen.getByRole("table", { name: "שורות חשבוניות ספק" });
    // Short label (the first column is 96px); the full "סה״כ 2 שורות" is its tooltip.
    expect(within(table).getByTitle("סה״כ 2 שורות").textContent).toMatch(/סה״כ · 2/);
  });

  it("groups by supplier with the spend and an inline role select", async () => {
    stubFetch();
    nav.search = "group=supplier";
    render(<ProcurementLedger />);
    await waitFor(() => expect(screen.getByRole("table", { name: "רכש לפי ספק" })).toBeTruthy());
    const table = screen.getByRole("table", { name: "רכש לפי ספק" });
    expect(within(table).getAllByLabelText("סוג ספק").length).toBe(1);
    expect(table.textContent).toContain("3,800");
  });
});

describe("pure ledger helpers", () => {
  it("field matching and the quarter pivot", () => {
    expect(matchLines([lamination, cardboard], { q: "למינציה", field: "item" }).map((line) => line.item_code)).toEqual(["LAM-32"]);
    expect(matchLines([lamination, cardboard], { q: "91002", field: "invoice" }).map((line) => line.item_code)).toEqual(["BRD-350"]);
    const quarters = quartersInRange("2026-01-01", "2026-12-09");
    expect(quarters).toEqual(["2026-01-01", "2026-04-01", "2026-07-01", "2026-10-01"]);
    const rows = quarterPivot(quarterInputsFromLines([lamination, { ...lamination, invoice_at: "2026-08-01T08:00:00Z", unit_price: 0.6, line_amount: 3000 }]), quarters, { from: "2026-01-01", to: "2026-12-09" });
    expect(rows).toHaveLength(1);
    expect(rows[0].cells["2026-10-01"].price).toBeCloseTo(0.66);
    expect(rows[0].priceDelta).toBeCloseTo(10);
  });
});

describe("נייר board (spec §5.13)", () => {
  it("shows tons and ₪ per ton by family and origin, a dash instead of 0 for a missing unit, and a trend", async () => {
    nav.pathname = "/purchasing/paper";
    vi.stubGlobal("fetch", vi.fn((url: string) => {
      if (url.startsWith("/api/admin/supplier-roles")) return json({ roles: [{ supplier_code: 1, role: "raw_material", origin_region: "import", notes: "" }] });
      if (url.startsWith("/api/admin/operations")) return json({ ...report, invoiceLines: { lines: [lamination], total_count: 1, truncated: false } });
      return json({
        from: "2022-01-01", to: "2026-12-09", paperTypeFilter: "",
        rows: [
          { paper_type: "כרומו מט", year: 2025, supplier_code: 1, supplier_name: "ספק א", unit: null, currency: "ILS", line_count: 2, invoice_count: 1, item_count: 1, amount: 50, quantity: null, weighted_unit_price: null, tons: null, unit_missing: true, unconfirmed_lines: 2, latest_sync: null },
          { paper_type: "כרומו מט", year: 2024, supplier_code: 1, supplier_name: "ספק א", unit: "טון", currency: "ILS", line_count: 1, invoice_count: 1, item_count: 1, amount: 6000, quantity: 2, weighted_unit_price: 3000, tons: 2, unit_missing: false, unconfirmed_lines: 1, latest_sync: null },
        ],
        rowsTruncated: false,
        items: [{ item_code: "P1", item_name: "כרומו מט 115", paper_type: "כרומו מט", gsm: 115, in_catalog: true, needs_confirmation: true, line_count: 3 }],
        paperTypes: ["כרומו מט"], latestSync: null,
        coverage: { invoiceLinesInRange: 10, paperLines: 3, missingUnitLines: 2, unknownCurrencyLines: 0, unconfirmedLines: 3, linesNotInCatalog: 0, catalogItems: 1, catalogConfirmedItems: 0 },
      });
    }));
    render(<PaperBoard />);
    const table = await screen.findByRole("table", { name: "נייר לפי משפחה, מקור ושנה" });
    await waitFor(() => expect(within(table).getAllByText("יבוא").length).toBeGreaterThan(0));
    expect(table.textContent).toMatch(/3,000\s₪/); // 6,000 / 2 t in 2024
    expect(table.textContent).not.toContain("לא ניתן לחשב");
    expect(within(table).getAllByRole("img").length).toBeGreaterThan(0); // the ₪/ton spark
    // The missing-unit lines open from the figure (the footnote keeps one line; the rest is behind its ⓘ).
    expect(document.querySelector('a[href*="flag=nounit"]')?.textContent).toMatch(/2/);
    // Lamination finishes get their own table in their own unit: no column labelled טון holds metres (round 2).
    await waitFor(() => expect(within(screen.getByRole("table", { name: "למינציה לפי גימור, מקור ושנה" })).getAllByText(/^למינציה מט/).length).toBeGreaterThan(0));
    const lamTable = screen.getByRole("table", { name: "למינציה לפי גימור, מקור ושנה" });
    expect(within(table).queryAllByText(/^למינציה/)).toHaveLength(0);
    expect(lamTable.querySelector("thead")?.textContent).toMatch(/₪ למטר/);
    expect(lamTable.querySelector("thead")?.textContent).not.toMatch(/טון/);
    expect(document.body.textContent).not.toMatch(TECHNICAL);
  });
});

describe("נייר: tons from sheets and lines set aside for review", () => {
  it("shows sheet tons, says how many lines were set aside, and opens their items", async () => {
    nav.pathname = "/purchasing/paper";
    vi.stubGlobal("fetch", vi.fn((url: string) => {
      if (url.startsWith("/api/admin/supplier-roles")) return json({ roles: [] });
      if (url.startsWith("/api/admin/operations")) return json({ ...report, invoiceLines: { lines: [], total_count: 0, truncated: false } });
      return json({
        from: "2022-01-01", to: "2026-12-09", paperTypeFilter: "",
        rows: [
          { paper_type: "כרומו מט", year: 2026, supplier_code: 1, supplier_name: "ספק א", unit: null, currency: "ILS", line_count: 3, invoice_count: 3, item_count: 1, amount: 9000, quantity: null, weighted_unit_price: null, tons: 2, unit_missing: true, unconfirmed_lines: 0, latest_sync: null, tons_source: "sheets", sheets: 40000, currency_assumed_lines: 3 },
          { paper_type: "כרומו מט", year: 2026, supplier_code: 1, supplier_name: "ספק א", unit: null, currency: "ILS", line_count: 2, invoice_count: 2, item_count: 1, amount: 90, quantity: null, weighted_unit_price: null, tons: null, unit_missing: true, unconfirmed_lines: 0, latest_sync: null, tons_source: "suspect", sheets: 10000, suspect_tons: 0.9, currency_assumed_lines: 2 },
        ],
        rowsTruncated: false,
        items: [
          { item_code: "310.157.090.064", item_name: "מט 64*90 157 קצר", paper_type: "כרומו מט", gsm: 157, sheet_w_cm: 90, sheet_h_cm: 64, in_catalog: true, needs_confirmation: false, line_count: 3, no_tons_lines: 0, suspect_lines: 0 },
          { item_code: "310.080.090.064", item_name: "מט 64*90 80 קצר", paper_type: "כרומו מט", gsm: 80, sheet_w_cm: 90, sheet_h_cm: 64, in_catalog: true, needs_confirmation: false, line_count: 2, no_tons_lines: 0, suspect_lines: 2 },
        ],
        paperTypes: ["כרומו מט"], latestSync: null,
        coverage: { invoiceLinesInRange: 10, paperLines: 5, missingUnitLines: 5, unknownCurrencyLines: 0, unconfirmedLines: 0, linesNotInCatalog: 0, catalogItems: 2, catalogConfirmedItems: 2, tonsFromUnitLines: 0, tonsFromSheetsLines: 3, tonsSuspectLines: 2, tonsMissingLines: 0, currencyAssumedLines: 5 },
      });
    }));
    Element.prototype.scrollIntoView = vi.fn();
    render(<PaperBoard />);
    const table = await screen.findByRole("table", { name: "נייר לפי משפחה, מקור ושנה" });
    await waitFor(() => expect(table.textContent).toMatch(/4,500\s₪/)); // 9,000 ₪ / 2 t; the suspect ₪90 is not in ₪ per ton
    expect(document.body.textContent).toContain("טון מחושב מגודל גיליון × משקל × כמות גיליונות");
    expect(document.body.textContent).toContain("מטבע ריק ב-BINA = ₪");
    expect(screen.getByText("שורות בלי טון")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /שורות הוצאו מהטון לבדיקה/ }));
    const items = await screen.findByRole("table", { name: "פריטים שסווגו כנייר" });
    expect(within(items).queryByText("מט 64*90 157 קצר")).toBeNull();
    expect(within(items).getByText("מט 64*90 80 קצר")).toBeTruthy();
    expect(screen.getByText("פריטים לבדיקה: מחיר לטון חריג")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "כל הפריטים" }));
    await waitFor(() => expect(within(screen.getByRole("table", { name: "פריטים שסווגו כנייר" })).getByText("מט 64*90 157 קצר")).toBeTruthy());
    expect(document.body.textContent).not.toMatch(TECHNICAL);
  });
});

describe("import file editor (spec §5.14)", () => {
  it("previews the landed cost per ton with the deposit excluded, in the sticky band", async () => {
    nav.pathname = "/purchasing/imports/new";
    vi.stubGlobal("fetch", vi.fn(() => json({ files: [], lines: [], suppliers: [], truncated: false, defaults: [{ valid_from: "2000-01-01", port_release_pct: 4, freight_amount_ils: 2600, freight_basis_tons: 25 }] })));
    render(<ImportFileEditor id="new" />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    fireEvent.change(screen.getByLabelText("אסמכתא / מספר תיק"), { target: { value: "IMP-1" } });
    fireEvent.change(screen.getByLabelText("טונות בתיק"), { target: { value: "25" } });
    fireEvent.change(screen.getByLabelText(/ברירת מחדל לשורות/), { target: { value: "3.7" } });
    fireEvent.change(screen.getAllByLabelText("סכום")[0], { target: { value: "17500" } });
    fireEvent.blur(screen.getAllByLabelText("סכום")[0]);
    expect((screen.getAllByLabelText("סכום")[0] as HTMLInputElement).value).toBe("17,500");
    fireEvent.click(screen.getByText("+ פיקדון (מוחזר)"));
    fireEvent.change(screen.getAllByLabelText("סכום")[1], { target: { value: "5700" } });
    // 17,500 × 3.7 = 64,750 + 4% release 2,590 + freight 2,600 = 69,940 / 25 t = 2,797.6
    await waitFor(() => expect(screen.getAllByText("עלות לטון")[0].parentElement?.textContent).toContain("2,798"));
    expect(screen.getByText(/פיקדון שהוחרג מהעלות/).textContent).toContain("5,700");
    // ILS lines have no rate field
    expect(screen.getAllByLabelText("שער לש״ח")).toHaveLength(1);
    // No "בפועל" line yet: the actual total is "—" with the reason, never "0 ₪" (kill list)
    const totals = document.querySelector("tfoot")?.textContent ?? "";
    expect(totals).toContain("64,750");
    expect(totals).not.toMatch(/·\s*0\s*₪/);
    expect(document.querySelector('tfoot [title^="אין עדיין שורות בפועל"]')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(TECHNICAL);
  });
});
