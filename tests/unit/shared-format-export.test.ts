import { describe, expect, it } from "vitest";
import { buildWorkbook } from "@/lib/export/xlsx";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
import { currencyLabel, due } from "@/lib/format/display";

describe("xlsx: mixed currencies (§3.7)", () => {
  const sheet = {
    name: "פירוט",
    columns: [
      { key: "supplier", label: "ספק" },
      { key: "qty", label: "כמות", type: "decimal" as const, sum: true },
      { key: "amount", label: "סכום", type: "money" as const, sum: true, currencyKey: "currency" },
      { key: "price", label: "מחיר ליחידה", type: "unit_price" as const, currencyKey: "currency" },
      { key: "currency", label: "מטבע" },
    ],
    rows: [
      { supplier: "גטר", qty: 100, amount: 74.68, price: 0.7468, currency: "ILS" },
      { supplier: "נוי", qty: 50, amount: 200, price: 4, currency: "ILS" },
      { supplier: "פרש", qty: 500, amount: 2689.5, price: 5.379, currency: "USD" },
    ],
  };

  it("formats each money cell in its row's currency and names the currency in Hebrew", () => {
    const ws = buildWorkbook({ sheets: [sheet] }).getWorksheet("פירוט")!;
    expect(ws.getCell("C2").numFmt).toBe('#,##0.00 "₪"');
    expect(ws.getCell("C4").numFmt).toBe('#,##0.00 "$"');
    expect(ws.getCell("D2").numFmt).toBe('#,##0.00## "₪"');
    expect(ws.getCell("D4").value).toBe(5.379);
    expect(ws.getCell("E2").value).toBe("ש״ח");
    expect(ws.getCell("E4").value).toBe("דולר");
  });

  it("adds one סה״כ row per currency (visible rows only), never adding ₪ to $", () => {
    const ws = buildWorkbook({ sheets: [sheet] }).getWorksheet("פירוט")!;
    expect(ws.getCell("A5").value).toBe("סה״כ ₪ (2 שורות)");
    expect(ws.getCell("A6").value).toBe("סה״כ $ (שורה אחת)");
    expect((ws.getCell("C5").value as { formula: string }).formula).toContain('--(E2:E4="ש״ח")');
    expect((ws.getCell("C6").value as { formula: string }).formula).toContain('--(E2:E4="דולר")');
    expect(ws.getCell("C6").numFmt).toBe('#,##0.00 "$"');
    // Quantities split by the same currency rows: the ₪ total never counts the $ line's quantity.
    expect((ws.getCell("B5").value as { formula: string }).formula).toContain('--(E2:E4="ש״ח")');
    expect((ws.getCell("B6").value as { formula: string }).formula).toContain('--(E2:E4="דולר")');
  });

  it("keeps the single SUBTOTAL row when every row has one currency", () => {
    const single = { ...sheet, rows: sheet.rows.slice(0, 2) };
    const ws = buildWorkbook({ sheets: [single] }).getWorksheet("פירוט")!;
    expect(ws.getCell("A4").value).toBe("סה״כ (2 שורות)");
    expect((ws.getCell("C4").value as { formula: string }).formula).toBe("SUBTOTAL(109,C2:C3)");
    expect(ws.getCell("A5").value).toBeNull();
  });
});

describe("export file names use Israel dates", () => {
  it("names a file exported at 00:45 Israel time on 10.12 with 10.12", () => {
    const at = new Date("2026-12-09T22:45:00Z");
    expect(xlsxFilename("חשבוניות פתוחות", { to: at })).toBe("חשבוניות פתוחות 10.12.2026.xlsx");
    expect(xlsxFilename("רכש", { search: "למינציה", from: "2026-01-01", to: "2026-12-10" })).toBe("רכש למינציה 1.1.2026–10.12.2026.xlsx");
  });
});

describe("display", () => {
  it("due() uses one format in the current year and adds the year only when it differs", () => {
    const now = new Date("2026-12-10T08:00:00Z");
    expect(due("2026-12-11", now).text).toBe("ו׳ 11.12");
    expect(due("2026-12-18", now).text).toBe("ו׳ 18.12");
    expect(due("2027-01-04", now).text).toBe("ב׳ 4.1.2027");
    expect(due("2026-12-08", now)).toMatchObject({ text: "באיחור 2 ימ׳", tone: "late" });
  });

  it("names currency codes in Hebrew", () => {
    expect(currencyLabel("ILS")).toBe("ש״ח");
    expect(currencyLabel("usd")).toBe("דולר");
    expect(currencyLabel(null)).toBe("—");
  });
});
