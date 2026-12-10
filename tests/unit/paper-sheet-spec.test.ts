import { describe, expect, it } from "vitest";
import cases from "@/tests/fixtures/paper-sheet-spec-cases.json";
import { paperSheetSpec, tonsFromSheets } from "@/lib/paper/sheet-spec";

/**
 * The sheet-size / grammage parser (twin of public.paper_sheet_spec). The same JSON cases were run against the
 * SQL function on a local database (all equal), so a change here must be made in the migration too.
 */
type Case = { note: string; code: string | null; name: string | null; gsm: number | null; w: number | null; h: number | null; source: string | null };

describe("paperSheetSpec: shared cases with the SQL function", () => {
  for (const c of cases as Case[]) {
    it(c.note, () => {
      expect(paperSheetSpec(c.code, c.name)).toEqual({ gsm: c.gsm, widthCm: c.w, heightCm: c.h, source: c.source });
    });
  }
});

describe("paperSheetSpec: separators and Hebrew names", () => {
  it.each([
    ["70X100", 70, 100],
    ["70x100", 70, 100],
    ["70×100", 70, 100],
    ["70*100", 70, 100],
    ["70 X 100", 70, 100],
    ["70 × 100", 70, 100],
    ["70Х100", 70, 100], // Cyrillic Х, as typed on a Russian layout
  ])("reads the size in %s", (size, w, h) => {
    expect(paperSheetSpec("", `כרומו מט ${size} 115 גר`)).toMatchObject({ gsm: 115, widthCm: w, heightCm: h });
  });

  it("reads משקל with a colon and ignores a package weight", () => {
    expect(paperSheetSpec("", "אופסט 50*70 משקל: 100").gsm).toBe(100);
    expect(paperSheetSpec("", "אופסט 50*70 משקל 20 ק״ג").gsm).toBeNull();
  });

  it("never reads a box's 3-D size, wherever it sits in the name", () => {
    expect(paperSheetSpec("", "קרטון 33*22*31 לאריזה")).toMatchObject({ widthCm: null, heightCm: null });
    expect(paperSheetSpec("", "33X22X31 קופסה")).toMatchObject({ widthCm: null, heightCm: null });
  });

  it("does not read a structured-looking code with another layout", () => {
    expect(paperSheetSpec("500.080.090", "")).toEqual({ gsm: null, widthCm: null, heightCm: null, source: null });
    expect(paperSheetSpec("A500.080.090.064", "")).toEqual({ gsm: null, widthCm: null, heightCm: null, source: null });
  });
});

describe("tonsFromSheets", () => {
  it("46,000 sheets of 90 × 64 cm at 80 g/m² are 2.12 t (the Hadera line: ₪8,056 ≈ ₪3,800/t)", () => {
    const spec = paperSheetSpec("500.080.090.064", "נע 64*90 80 קצר");
    const tons = tonsFromSheets(46000, spec)!;
    expect(tons).toBeCloseTo(2.11968, 5);
    expect(8056 / tons).toBeGreaterThan(3700);
    expect(8056 / tons).toBeLessThan(3900);
  });

  it("keeps a credit note negative and needs every part", () => {
    expect(tonsFromSheets(-1000, { gsm: 100, widthCm: 70, heightCm: 100 })).toBeCloseTo(-0.07, 6);
    expect(tonsFromSheets(1000, { gsm: null, widthCm: 70, heightCm: 100 })).toBeNull();
    expect(tonsFromSheets(0, { gsm: 100, widthCm: 70, heightCm: 100 })).toBeNull();
    expect(tonsFromSheets(null, { gsm: 100, widthCm: 70, heightCm: 100 })).toBeNull();
  });
});
