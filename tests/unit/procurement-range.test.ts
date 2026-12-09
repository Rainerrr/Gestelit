import { afterEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({ createServiceSupabase: () => ({ rpc: mocks.rpc }) }));
import { fetchProcurementAnalysis, fetchProcurementDataCheck } from "@/lib/data/operations";
import { clearMemoryCache } from "@/lib/server/memory-cache";
import { PROCUREMENT_DEFAULT_PERIOD, defaultProcurementRange, procurementRangePresets, resolveProcurementRange } from "@/lib/procurement/range";
import { parseSupplierRoleFilter, validateSupplierRole } from "@/lib/procurement/supplier-roles";

afterEach(() => { clearMemoryCache(); vi.clearAllMocks(); });
const rpcReturns = (data: unknown) => mocks.rpc.mockImplementation(() => ({ abortSignal: async () => ({ data, error: null }) }));
const now = new Date("2026-12-09T22:30:00Z"); // already 10 Dec in Israel

describe("procurement default range (G5: year to date, centralised)", () => {
  it("defaults to 1 January of the Israel business year up to today", () => {
    expect(PROCUREMENT_DEFAULT_PERIOD).toBe("year_to_date");
    expect(defaultProcurementRange(now)).toEqual({ from: "2026-01-01", to: "2026-12-10" });
    // New Year's Eve in UTC is already 1 January in Israel: a one-day range of the new year.
    expect(defaultProcurementRange(new Date("2026-12-31T22:30:00Z"))).toEqual({ from: "2027-01-01", to: "2027-01-01" });
  });
  it("labels the range in Hebrew and says which parts are defaults", () => {
    expect(resolveProcurementRange({}, now)).toMatchObject({ source: "default", label: "1 בינואר 2026 עד 10 בדצמבר 2026", note: "ברירת מחדל: מתחילת השנה ועד היום" });
    expect(resolveProcurementRange({ from: "2026-01-01" }, now)).toMatchObject({ from: "2026-01-01", to: "2026-12-10", source: "default_to", label: "1 בינואר 2026 עד 10 בדצמבר 2026" });
    expect(resolveProcurementRange({ from: "2026-01-01", to: "2026-06-30" }, now).source).toBe("requested");
    expect(resolveProcurementRange({ to: "2025-06-30" }, now)).toMatchObject({ from: "2025-01-01", source: "default_from", note: "תאריך ההתחלה הוא ברירת מחדל (1 בינואר של שנת תאריך הסיום)" });
  });
  it("offers the four range chips (B4) on Israel dates", () => {
    expect(procurementRangePresets(now)).toEqual([
      { key: "ytd", label: "מתחילת השנה", from: "2026-01-01", to: "2026-12-10" },
      { key: "12m", label: "12 חודשים", from: "2025-12-10", to: "2026-12-10" },
      { key: "last_year", label: "שנה קודמת", from: "2025-01-01", to: "2025-12-31" },
      { key: "24m", label: "24 חודשים", from: "2024-12-10", to: "2026-12-10" },
    ]);
  });
});

describe("procurement analysis data layer", () => {
  it("passes the supplier and role filters to the RPC and returns the range used", async () => {
    rpcReturns({ sourceRows: 6, invoiceCount: 3 });
    const result = await fetchProcurementAnalysis({ from: "2026-01-01", to: "2026-12-09", search: " למינציה מט ", supplierCode: 990001, supplierRole: "raw_material" });
    expect(mocks.rpc).toHaveBeenCalledWith("get_procurement_analysis", { date_from: "2026-01-01", date_to: "2026-12-09", search_text: "למינציה מט", filter_supplier_code: 990001, filter_supplier_role: "raw_material" });
    expect(result.appliedFilters).toEqual({ from: "2026-01-01", to: "2026-12-09", search: "למינציה מט", supplierCode: 990001, supplierRole: "raw_material" });
    expect(result.range).toMatchObject({ source: "requested", label: "1 בינואר 2026 עד 9 בדצמבר 2026" });
    expect(result.invoiceCountMeaning).toContain("never invoices");
  });
  it("sends null filters when none are given and rejects invalid input before any query", async () => {
    rpcReturns({ sourceRows: 1 });
    await fetchProcurementAnalysis({ from: "2026-01-01", to: "2026-02-01" });
    expect(mocks.rpc.mock.calls[0][1]).toMatchObject({ filter_supplier_code: null, filter_supplier_role: null });
    await expect(fetchProcurementAnalysis({ from: "2026-03-01", to: "2026-02-01" })).rejects.toThrow("INVALID_DATE_RANGE");
    await expect(fetchProcurementAnalysis({ supplierCode: -4 })).rejects.toThrow("INVALID_SUPPLIER_CODE");
    await expect(fetchProcurementAnalysis({ supplierRole: "roll" as never })).rejects.toThrow("INVALID_SUPPLIER_ROLE_FILTER");
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
  it("caches per filter set so a supplier-filtered answer never reuses the unfiltered one", async () => {
    rpcReturns({ sourceRows: 1 });
    const period = { from: "2026-01-01", to: "2026-02-01" };
    await fetchProcurementAnalysis(period);
    await fetchProcurementAnalysis({ ...period, supplierCode: 5 });
    await fetchProcurementAnalysis(period);
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
  });
});

describe("procurement data check data layer", () => {
  it("calls the data-check RPC with the resolved range", async () => {
    rpcReturns({ valid: true, grains: [] });
    const result = await fetchProcurementDataCheck({ from: "2026-01-01", to: "2026-12-09", search: "למינציה" });
    expect(mocks.rpc).toHaveBeenCalledWith("get_procurement_data_check", { date_from: "2026-01-01", date_to: "2026-12-09", search_text: "למינציה" });
    expect(result.range.label).toBe("1 בינואר 2026 עד 9 בדצמבר 2026");
  });
});

describe("supplier role validation", () => {
  it("accepts the four roles and rejects anything else", () => {
    expect(validateSupplierRole({ supplier_code: "77", role: "subcontractor", origin_region: "local", notes: " למינציה " })).toEqual({ supplier_code: 77, role: "subcontractor", origin_region: "local", notes: "למינציה" });
    expect(validateSupplierRole({ supplier_code: 5, role: "raw_material" }).origin_region).toBe("unknown");
    for (const bad of [{ supplier_code: 0, role: "other" }, { supplier_code: 5, role: "rolls" }, { supplier_code: 5, role: "other", origin_region: "mars" }, { supplier_code: 5, role: "other", notes: "x".repeat(2001) }])
      expect(() => validateSupplierRole(bad)).toThrow("INVALID_SUPPLIER_ROLE");
  });
  it("parses the analysis role filter", () => {
    expect(parseSupplierRoleFilter(undefined)).toBeUndefined();
    expect(parseSupplierRoleFilter("unassigned")).toBe("unassigned");
    expect(() => parseSupplierRoleFilter("x")).toThrow();
  });
});
