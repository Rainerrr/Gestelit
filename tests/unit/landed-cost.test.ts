import { describe, expect, it } from "vitest";
import {
  calculateLandedCost,
  defaultsForDate,
  validateCostLines,
  validateImportFile,
  validateLandedDefault,
  type CostLine,
  type ImportFileInput,
  type LandedDefaults,
} from "@/lib/landed-cost/calculator";
import { normalizeLandedCostRows } from "../../scripts/lib/landed-cost-import.mjs";

const defaults: LandedDefaults = { valid_from: "2000-01-01", port_release_pct: 4, freight_amount_ils: 2600, freight_basis_tons: 25 };
const file = (patch: Partial<ImportFileInput> = {}): ImportFileInput => ({
  id: null,
  reference: "IMP-1",
  po_document_no: null,
  work_year: null,
  supplier_code: null,
  supplier_name: "",
  incoterm: "FOB",
  origin_port: "",
  paper_type: null,
  currency: "USD",
  fx_rate: 3.7,
  fx_date: null,
  total_tons: 25,
  order_date: "2026-12-01",
  status: "estimated",
  port_release_pct_override: null,
  notes: "",
  ...patch,
});
const line = (patch: Partial<CostLine>): CostLine => ({
  kind: "goods",
  stage: "estimated",
  amount: 0,
  currency: "ILS",
  fx_rate: null,
  is_refundable_deposit: false,
  ...patch,
});
// 25 t x 700 $/t = 17,500 $ at 3.7 = 64,750 ILS.
const goods = line({ kind: "goods", amount: 17500, currency: "USD" });
const deposit = line({ kind: "deposit", amount: 5700, is_refundable_deposit: true });

describe("landed cost calculator", () => {
  it("matches the hand calculation: 25 t, 700 $/t, 4% + 2,600, 5,700 deposit excluded", () => {
    const r = calculateLandedCost(file(), [goods, deposit], defaults);
    // 64,750 + 2,590 (4%) + 2,600 = 69,940 -> 2,797.60 per ton
    expect(r.estimated.components.goods.ils).toBeCloseTo(64750, 6);
    expect(r.estimated.components.port_release).toEqual({ ils: expect.closeTo(2590, 6), source: "default" });
    expect(r.estimated.components.freight).toEqual({ ils: 2600, source: "default" });
    expect(r.estimated.total_ils).toBeCloseTo(69940, 6);
    expect(r.estimated.per_ton_ils).toBeCloseTo(2797.6, 6);
    expect(r.deposits_excluded_ils).toBe(5700);
  });

  it("excludes any line flagged as a refundable deposit, whatever its kind", () => {
    const r = calculateLandedCost(file(), [goods, line({ kind: "other", amount: 999, is_refundable_deposit: true })], defaults);
    expect(r.estimated.total_ils).toBeCloseTo(69940, 6);
    expect(r.deposits_excluded_ils).toBe(999);
  });

  it("an actual port-release amount overrides the default only in its own file", () => {
    const overridden = calculateLandedCost(file(), [goods, line({ kind: "port_release", amount: 3000 })], defaults);
    const untouched = calculateLandedCost(file({ reference: "IMP-2" }), [goods], defaults);
    expect(overridden.estimated.components.port_release).toEqual({ ils: 3000, source: "lines" });
    expect(overridden.estimated.total_ils).toBeCloseTo(70350, 6);
    expect(untouched.estimated.total_ils).toBeCloseTo(69940, 6);
    expect(defaults.port_release_pct).toBe(4);
  });

  it("a file percentage override applies to that file only", () => {
    const r = calculateLandedCost(file({ port_release_pct_override: 6 }), [goods], defaults);
    expect(r.estimated.components.port_release).toEqual({ ils: expect.closeTo(3885, 6), source: "file_pct" });
  });

  it("converts each line at its own rate, falls back to the file rate, and never treats a missing rate as 0", () => {
    const own = calculateLandedCost(file(), [line({ kind: "goods", amount: 17500, currency: "USD", fx_rate: 3.6 })], defaults);
    expect(own.estimated.components.goods.ils).toBeCloseTo(63000, 6);
    const ils = calculateLandedCost(file(), [goods, line({ kind: "customs", amount: 500, currency: "ILS", fx_rate: 9 })], defaults);
    expect(ils.estimated.components.customs.ils).toBe(500);
    const missing = calculateLandedCost(file(), [goods, line({ kind: "insurance", amount: 100, currency: "EUR" })], defaults);
    expect(missing.estimated.components.insurance.ils).toBeNull();
    expect(missing.estimated.total_ils).toBeNull();
    expect(missing.estimated.per_ton_ils).toBeNull();
    expect(missing.lines_missing_fx).toBe(1);
  });

  it("shows estimated and final side by side; final recomputes the default release on actual goods", () => {
    const r = calculateLandedCost(
      file(),
      [goods, line({ kind: "goods", stage: "final", amount: 17500, currency: "USD", fx_rate: 3.65 }), line({ kind: "freight", stage: "final", amount: 3100 })],
      defaults,
    );
    expect(r.estimated.total_ils).toBeCloseTo(69940, 6);
    // 63,875 + 2,555 + 3,100
    expect(r.final.total_ils).toBeCloseTo(69530, 6);
    expect(r.final.components.goods.source).toBe("lines");
    expect(r.final.components.port_release.source).toBe("default");
    expect(r.final.components.freight).toEqual({ ils: 3100, source: "lines" });
  });

  it("labels final components that still carry the estimate", () => {
    const r = calculateLandedCost(file(), [goods, line({ kind: "broker", amount: 800 })], defaults);
    expect(r.final.components.broker).toEqual({ ils: 800, source: "estimate" });
    expect(r.final.components.goods.source).toBe("estimate");
  });

  it("charges freight per started 25 t and needs tonnage", () => {
    expect(calculateLandedCost(file({ total_tons: 30 }), [goods], defaults).estimated.components.freight.ils).toBe(5200);
    const noTons = calculateLandedCost(file({ total_tons: null }), [goods], defaults);
    expect(noTons.estimated.components.freight.ils).toBeNull();
    expect(noTons.estimated.per_ton_ils).toBeNull();
  });

  it("a missing goods line leaves the total unknown instead of 0", () => {
    const r = calculateLandedCost(file(), [], defaults);
    expect(r.estimated.components.goods).toEqual({ ils: null, source: "missing" });
    expect(r.estimated.total_ils).toBeNull();
  });

  it("dated defaults: a later default never changes files dated before it", () => {
    const list: LandedDefaults[] = [defaults, { ...defaults, valid_from: "2027-01-01", port_release_pct: 5 }];
    expect(defaultsForDate(list, "2026-12-01")?.port_release_pct).toBe(4);
    expect(defaultsForDate(list, "2027-02-01")?.port_release_pct).toBe(5);
    const later = calculateLandedCost(file({ order_date: "2027-02-01" }), [goods], defaultsForDate(list, "2027-02-01"));
    expect(later.estimated.total_ils).toBeCloseTo(64750 + 3237.5 + 2600, 6);
    const overridden = calculateLandedCost(
      file({ order_date: "2027-02-01" }),
      [goods, line({ kind: "port_release", amount: 3000 })],
      defaultsForDate(list, "2027-02-01"),
    );
    expect(overridden.estimated.total_ils).toBeCloseTo(70350, 6);
  });
});

describe("landed cost validation", () => {
  it("accepts a valid file and rejects bad values", () => {
    expect(validateImportFile({ reference: " IMP-7 ", currency: "USD", total_tons: "25", fx_rate: "3.7" })).toMatchObject({
      reference: "IMP-7",
      total_tons: 25,
      fx_rate: 3.7,
      status: "estimated",
    });
    for (const bad of [
      { reference: "" },
      { reference: "A", currency: "XYZ" },
      { reference: "A", total_tons: 0 },
      { reference: "A", fx_rate: -1 },
      { reference: "A", order_date: "2026-02-30" },
      { reference: "A", port_release_pct_override: 101 },
      { reference: "A", id: "not-a-uuid" },
    ])
      expect(() => validateImportFile(bad)).toThrow("INVALID_IMPORT_FILE");
  });

  it("validates cost lines and forces the deposit flag on deposits", () => {
    expect(validateCostLines([{ kind: "deposit", amount: 5700 }])[0]).toMatchObject({ is_refundable_deposit: true, stage: "estimated", currency: "ILS" });
    for (const bad of [[{ kind: "goods", amount: -1 }], [{ kind: "tax", amount: 1 }], [{ kind: "goods", amount: "" }], [{ kind: "goods", amount: 1, currency: "JPY" }], "x"])
      expect(() => validateCostLines(bad)).toThrow("INVALID_COST_LINES");
  });

  it("validates a new default", () => {
    expect(validateLandedDefault({ valid_from: "2027-01-01", port_release_pct: 5, freight_amount_ils: 2600 })).toMatchObject({ freight_basis_tons: 25 });
    expect(() => validateLandedDefault({ valid_from: "2027-01-01", port_release_pct: 150, freight_amount_ils: 2600 })).toThrow("INVALID_DEFAULT");
  });
});

describe("landed cost spreadsheet import", () => {
  it("groups rows per file, maps Hebrew headers and reports bad rows", () => {
    const result = normalizeLandedCostRows([
      ["תיק", "ספק", "טון", "תאריך הזמנה", "שער תיק", "סוג עלות", "שלב", "סכום", "מטבע", "פיקדון מוחזר", "עמודה זרה"],
      ["IMP-1", "ספק סין", 25, "01/12/2026", 3.7, "סחורה", "הערכה", 17500, "$", "", ""],
      ["IMP-1", "", "", "", "", "פיקדון", "בפועל", "5,700", "₪", "כן", ""],
      ["IMP-1", "", "", "", "", "הובלה", "בפועל", 3100, "ש\"ח", "", ""],
      ["", "", "", "", "", "סחורה", "", 1, "", "", ""],
      ["IMP-2", "", "", "", "", "סוג לא ידוע", "", 1, "", "", ""],
    ]);
    expect(result.unknownColumns).toEqual(["עמודה זרה"]);
    expect(result.errors.map((e) => e.row)).toEqual([5, 6]);
    expect(result.files).toHaveLength(1);
    const [entry] = result.files;
    expect(entry.file).toMatchObject({ reference: "IMP-1", total_tons: 25, order_date: "2026-12-01", currency: "USD", fx_rate: 3.7 });
    expect(entry.lines).toEqual([
      expect.objectContaining({ kind: "goods", stage: "estimated", amount: 17500, currency: "USD", is_refundable_deposit: false }),
      expect.objectContaining({ kind: "deposit", stage: "final", amount: 5700, currency: "ILS", is_refundable_deposit: true }),
      expect.objectContaining({ kind: "freight", stage: "final", amount: 3100, currency: "ILS" }),
    ]);
    const validFile = validateImportFile(entry.file);
    const r = calculateLandedCost(validFile, validateCostLines(entry.lines), defaults);
    expect(r.estimated.total_ils).toBeCloseTo(69940, 6);
    expect(r.final.total_ils).toBeCloseTo(70440, 6);
    expect(r.deposits_excluded_ils).toBe(5700);
  });

  it("refuses a sheet without the required columns", () => {
    expect(normalizeLandedCostRows([["ספק", "סכום"], ["x", 1]]).errors[0].row).toBe(1);
  });
});
