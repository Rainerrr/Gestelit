import { describe, expect, it } from "vitest";
import { defaultPaperRange, summarizePaper, type PaperRow } from "@/lib/paper/summary";
import { procurementExtraToolDefinitions } from "@/lib/ai/tools/procurement-extra-tools";
import { aiToolDefinitions } from "@/lib/ai/tools/bina-tools";

const row = (patch: Partial<PaperRow>): PaperRow => ({
  paper_type: "כרומו מט",
  year: 2025,
  supplier_code: 1,
  supplier_name: "ספק א",
  unit: "טון",
  currency: "ILS",
  line_count: 1,
  invoice_count: 1,
  item_count: 1,
  amount: 0,
  quantity: null,
  weighted_unit_price: null,
  tons: null,
  unit_missing: false,
  unconfirmed_lines: 1,
  latest_sync: null,
  ...patch,
});

describe("paper grouping", () => {
  const rows = [
    row({ amount: 6000, quantity: 2, weighted_unit_price: 3000, tons: 2 }),
    row({ unit: null, unit_missing: true, amount: 50, line_count: 3 }),
    row({ supplier_code: 2, supplier_name: "ספק ב", unit: "גיליון", amount: 900, quantity: 1000, weighted_unit_price: 0.9 }),
    row({ currency: "USD", amount: 1400, quantity: 2, weighted_unit_price: 700, tons: 2 }),
    row({ year: 2026, unit: "ק\"ג", amount: 4800, quantity: 1500, tons: 1.5 }),
    row({ paper_type: "אופסט", year: 2024, amount: 100, unit: null, unit_missing: true, unconfirmed_lines: 0 }),
  ];
  const summary = summarizePaper(rows, { from: "2022-01-01", to: "2026-12-09" });

  it("keeps currencies apart and never turns a missing unit into tons or 0", () => {
    const chromo = summary.find((s) => s.paperType === "כרומו מט")!;
    const y2025 = chromo.years.find((y) => y.year === 2025)!;
    const ils = y2025.cells.find((c) => c.currency === "ILS")!;
    expect(ils.amount).toBe(6950);
    expect(ils.tons).toBe(2);
    expect(ils.tonsCoverage).toBe("partial");
    expect(ils.pricePerTon).toBe(3000); // only amounts that have tons
    expect(ils.missingUnitLines).toBe(3);
    expect(ils.suppliers).toEqual(["ספק א", "ספק ב"]);
    const usd = y2025.cells.find((c) => c.currency === "USD")!;
    expect(usd).toMatchObject({ amount: 1400, tons: 2, pricePerTon: 700, tonsCoverage: "full" });
    const offset = summary.find((s) => s.paperType === "אופסט")!;
    expect(offset.years[0].cells[0]).toMatchObject({ tons: null, pricePerTon: null, tonsCoverage: "none", missingUnitLines: 1 });
  });

  it("orders years newest first and builds a yearly trend in the main currency over the whole range", () => {
    const chromo = summary.find((s) => s.paperType === "כרומו מט")!;
    expect(chromo.years.map((y) => y.year)).toEqual([2026, 2025]);
    expect(chromo.trendCurrency).toBe("ILS");
    expect(chromo.trend).toEqual([
      { year: 2022, amount: 0 },
      { year: 2023, amount: 0 },
      { year: 2024, amount: 0 },
      { year: 2025, amount: 6950 },
      { year: 2026, amount: 4800 },
    ]);
    expect(chromo.unconfirmedLines).toBe(5);
  });

  it("defaults to five calendar years", () => {
    expect(defaultPaperRange(new Date("2026-12-09T08:00:00Z"))).toEqual({ from: "2022-01-01", to: "2026-12-09" });
  });

  it("registers the read-only purchasing tools once", () => {
    for (const tool of procurementExtraToolDefinitions)
      expect(aiToolDefinitions.filter((t) => t.name === tool.name)).toHaveLength(1);
  });
});
