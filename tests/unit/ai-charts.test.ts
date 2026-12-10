import { beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";

const mocks = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@/lib/ai/tables/store", async (original) => ({
  ...(await original<typeof import("@/lib/ai/tables/store")>()),
  loadTableExport: mocks.load,
}));
vi.mock("@/lib/auth/portal-session", () => ({ getPortalSessionUser: vi.fn(async () => ({ id: "11111111-1111-4111-8111-111111111111", portal_role: "admin", full_name: "מנהל בדיקה" })) }));

import { autoChartInput, bucketOf, buildChart, chartArtifact, chartExportSpec, chartWorkbook, collectNumbers, grounded, hasChartIntent, parseStoredChart, renderChartInput, type BuiltChart, type ChartSource } from "@/lib/ai/charts/build";
import { buildTableDownload } from "@/lib/ai/tables/download";
import { buildWorkbookBuffer } from "@/lib/export/xlsx";
import { canonicalJson } from "@/lib/ai/tables/store";
import { capProse, countWords, PROSE_WORD_CAP, wantsDetail } from "@/lib/ai/answer-prose";
import { titleFilename } from "@/lib/ai/tables/filename";

const OWNER = "11111111-1111-4111-8111-111111111111";
const TABLE_ID = "22222222-2222-4222-8222-222222222222";

const purchases: ChartSource = {
  id: TABLE_ID,
  title: "רכש למינציה · 1.1.2026–10.12.2026",
  columns: [
    { key: "invoice_date", label: "תאריך חשבונית", type: "date" },
    { key: "supplier_name", label: "ספק", type: "text" },
    { key: "amount", label: "סכום", type: "money", sum: true },
    { key: "currency", label: "מטבע", type: "text" },
  ],
  rows: [
    { invoice_date: "2026-01-05", supplier_name: "גטר", amount: 1000, currency: "ILS" },
    { invoice_date: "2026-01-20", supplier_name: "מנוי", amount: 500, currency: "ILS" },
    { invoice_date: "2026-02-03", supplier_name: "גטר", amount: 700, currency: "ILS" },
    { invoice_date: "2026-03-15", supplier_name: "מנוי", amount: 300, currency: "ILS" },
    { invoice_date: "2026-03-16", supplier_name: "דאי", amount: 200, currency: "USD" },
  ],
};

async function readBook(spec: ReturnType<typeof chartWorkbook>) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load((await buildWorkbookBuffer(spec)) as unknown as ArrayBuffer);
  return book;
}

describe("render_chart input (zod)", () => {
  it("accepts an encoding and rejects strings as numbers and over-cap series", () => {
    expect(renderChartInput.safeParse({ type: "bar", title: "x", table_id: TABLE_ID, x: "ספק", y: ["סכום"] }).success).toBe(true);
    expect(renderChartInput.safeParse({ type: "bar", title: "x", categories: ["a"], series: [{ label: "s", values: ["12"] }] }).success).toBe(false);
    expect(renderChartInput.safeParse({ type: "bar", title: "x", categories: ["a"], series: Array.from({ length: 7 }, () => ({ label: "s", values: [1] })) }).success).toBe(false);
    expect(renderChartInput.safeParse({ type: "line", title: "x", categories: Array.from({ length: 61 }, (_, i) => String(i)), series: [{ label: "s", values: [] }] }).success).toBe(false);
    expect(renderChartInput.safeParse({ type: "pie3d", title: "x" }).success).toBe(false);
  });
});

describe("charts from a table this turn read", () => {
  it("buckets dates by month and never adds shekels to dollars (one series per currency)", () => {
    const result = buildChart({ type: "line", title: "הוצאות לפי חודש", table_id: TABLE_ID, x: "תאריך חשבונית", y: ["סכום"], time_bucket: "month" }, { tables: [purchases], evidence: [] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const chart = result.chart;
    expect(chart.type).toBe("line");
    expect(chart.xType).toBe("time");
    expect(chart.points.map((point) => point.x)).toEqual(["ינואר 2026", "פברואר 2026", "מרץ 2026"]);
    expect(chart.series.map((series) => series.currency)).toEqual(["ILS", "USD"]);
    expect(chart.points[0].values).toEqual([1500, null]);
    expect(chart.points[2].values).toEqual([300, 200]);
    expect(chart.note).toMatch(/לפי מטבע/);
    expect(chart.unit).toBe("money");
  });

  it("ranks categories (bar_list) and falls back from donut when parts are not one whole", () => {
    const ranked = buildChart({ type: "bar_list", title: "לפי ספק", table_id: TABLE_ID, x: "supplier_name", y: ["amount"], series_by: null }, { tables: [{ ...purchases, rows: purchases.rows.slice(0, 4) }], evidence: [] });
    expect(ranked.ok && ranked.chart.points.map((point) => point.x)).toEqual(["גטר", "מנוי"]);
    const avgDonut = buildChart({ type: "donut", title: "ממוצע", table_id: TABLE_ID, x: "ספק", y: ["סכום"], aggregate: "avg" }, { tables: [{ ...purchases, rows: purchases.rows.slice(0, 4) }], evidence: [] });
    expect(avgDonut.ok && avgDonut.chart.type).toBe("bar_list");
    const twoPoints = buildChart({ type: "line", title: "מעט", table_id: TABLE_ID, x: "ספק", y: ["סכום"] }, { tables: [purchases], evidence: [] });
    expect(twoPoints.ok && twoPoints.chart.type).toBe("bar");
  });

  it("builds a pivot (rows × columns) and reports unknown columns with the available ones", () => {
    const pivot = buildChart({ type: "pivot", title: "ספק × חודש", table_id: TABLE_ID, x: "ספק", series_by: "תאריך חשבונית", y: ["סכום"], time_bucket: "month" }, { tables: [{ ...purchases, rows: purchases.rows.slice(0, 4) }], evidence: [] });
    expect(pivot.ok).toBe(true);
    if (pivot.ok) {
      expect(pivot.chart.pivot?.cols).toEqual(["ינואר 2026", "פברואר 2026", "מרץ 2026"]);
      expect(pivot.chart.pivot?.rows[0]).toBe("גטר");
      expect(pivot.chart.pivot?.cells[0]).toEqual([1000, 700, null]);
    }
    const unknown = buildChart({ type: "bar", title: "x", table_id: TABLE_ID, x: "לקוח", y: ["סכום"] }, { tables: [purchases], evidence: [] });
    expect(unknown).toMatchObject({ ok: false, error: "CHART_COLUMN_UNKNOWN" });
    if (!unknown.ok) expect(unknown.hint).toContain("תאריך חשבונית");
    expect(buildChart({ type: "bar", title: "x", table_id: "nope", x: "ספק" }, { tables: [purchases, { ...purchases, id: "other" }], evidence: [] })).toMatchObject({ ok: false, error: "CHART_TABLE_UNKNOWN" });
  });
});

describe("inline numbers must come from the turn's tool results", () => {
  it("accepts rounded tool figures and rejects invented ones", () => {
    const evidence = collectNumbers({ rows: [{ total: 31953.4, prev: "72,724" }, { rate: 0.39 }] });
    expect(grounded(31953, evidence)).toBe(true);
    expect(grounded(39, evidence)).toBe(true);
    expect(grounded(50000, evidence)).toBe(false);
    const ok = buildChart({ type: "kpi", title: "מכירות", kpis: [{ label: "החודש", value: 31953, compare_value: 72724, compare_label: "חודש שעבר", unit: "money" }] }, { tables: [], evidence });
    expect(ok.ok && ok.chart.kpis?.[0].deltaPct).toBe(-56.1);
    const invented = buildChart({ type: "bar", title: "x", categories: ["א", "ב"], series: [{ label: "s", values: [31953, 123456] }] }, { tables: [], evidence });
    expect(invented).toMatchObject({ ok: false, error: "CHART_VALUES_NOT_IN_RESULTS" });
  });
});

describe("chart export: §3.7 contract, checked on the real bytes", () => {
  const built = (): BuiltChart => {
    const result = buildChart({ type: "bar", title: "הוצאות למינציה לפי חודש · 1.1.2026–10.12.2026", table_id: TABLE_ID, x: "תאריך חשבונית", y: ["סכום"], time_bucket: "month" }, { tables: [purchases], evidence: [] });
    if (!result.ok) throw new Error(result.error);
    return result.chart;
  };

  it("writes header row 1, SUBTOTAL totals per currency column, a פרטים sheet and a Hebrew file name", async () => {
    const book = await readBook(chartWorkbook(built(), { generatedBy: "מנהל בדיקה", now: new Date("2026-12-10T10:00:00Z") }));
    const names = book.worksheets.map((sheet) => sheet.name);
    expect(names).toEqual(["נתוני הגרף", "פרטים"]);
    const data = book.getWorksheet("נתוני הגרף")!;
    expect(data.getRow(1).values).toEqual([undefined, "חודש", "₪ שקל", "$ דולר"]);
    expect(data.getCell("B2").value).toBe(1500);
    const totalsRow = data.getRow(data.rowCount);
    expect(String(totalsRow.getCell(1).value)).toMatch(/^סה״כ/);
    expect((totalsRow.getCell(2).value as { formula: string }).formula).toMatch(/^SUBTOTAL\(109,B2:B4\)/);
    expect((totalsRow.getCell(3).value as { formula: string }).formula).toMatch(/^SUBTOTAL\(109,C2:C4\)/);
    expect(data.getCell("B2").numFmt).toContain("₪");
    expect(data.getCell("C4").numFmt).toContain("$");
    const details = book.getWorksheet("פרטים")!;
    const text = details.getSheetValues().flat().filter(Boolean).join(" | ");
    expect(text).toContain("הוצאות למינציה לפי חודש");
    expect(text).toContain("מנהל בדיקה");
    expect(titleFilename(built().title)).toBe("הוצאות למינציה לפי חודש 1.1.2026–10.12.2026.xlsx");
  });

  it("is stored as a closed spec under 16 kB and served by the table download route for its owner", async () => {
    const chart = built();
    const spec = chartExportSpec(chart);
    expect(canonicalJson(spec).length).toBeLessThan(16000);
    expect(parseStoredChart(spec)).toEqual(JSON.parse(JSON.stringify(chart)));
    expect(parseStoredChart({ v: "chart", chart: { ...chart, points: [{ x: "a", values: ["1"] }] } })).toBeNull();
    mocks.load.mockResolvedValueOnce({ status: "ok", id: TABLE_ID, kind: "purchase_table", spec, createdAt: null });
    const download = await buildTableDownload({ id: TABLE_ID, format: "xlsx", kind: "purchase_table", viewer: { id: OWNER } });
    expect(download.status).toBe(200);
    if (download.status !== 200) return;
    expect(download.filename).toBe("הוצאות למינציה לפי חודש 1.1.2026–10.12.2026.xlsx");
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(download.body as unknown as ArrayBuffer);
    expect(book.worksheets.map((sheet) => sheet.name)).toEqual(["נתוני הגרף", "פרטים"]);
  });

  it("gives the artifact a Hebrew filename, dataset size and the channel's download route", () => {
    const artifact = chartArtifact(built(), { id: TABLE_ID }, { downloadBase: "/api/sales/ai/tables" });
    expect(artifact.downloadUrl).toBe(`/api/sales/ai/tables/${TABLE_ID}?format=xlsx`);
    expect(artifact.filename).toMatch(/\.xlsx$/);
    expect(artifact.rows).toBe(3);
    expect(artifact.columns).toBe(3);
    expect(artifact).not.toHaveProperty("summable");
  });

  it("writes kpi deltas as real percentages and pivot totals", async () => {
    const kpi = buildChart({ type: "kpi", title: "מכירות", kpis: [{ label: "החודש", value: 120, compare_value: 100, unit: "money" }] }, { tables: [], evidence: [120, 100] });
    if (!kpi.ok) throw new Error(kpi.error);
    const book = await readBook(chartWorkbook(kpi.chart));
    const sheet = book.getWorksheet("מדדים")!;
    expect(sheet.getCell("F2").value).toBeCloseTo(0.2);
    expect(sheet.getCell("F2").numFmt).toContain("%");
  });
});

describe("auto chart and intent", () => {
  it("recognises chart requests and builds a sensible default encoding", () => {
    expect(hasChartIntent("הוצאות למינציה לפי חודש בשנה האחרונה, עם גרף")).toBe(true);
    expect(hasChartIntent("מי 10 הלקוחות הגדולים השנה? תן לי באקסל")).toBe(false);
    const input = autoChartInput(purchases, "לפי חודש עם גרף");
    expect(input).toMatchObject({ table_id: TABLE_ID, x: "invoice_date", y: ["amount"], time_bucket: "month" });
    expect(bucketOf("2026-12-09", "week")?.label).toBe("שבוע 6.12.2026");
    expect(bucketOf("2026-05-01", "quarter")?.label).toBe("רבעון 2 2026");
  });
});

describe("brevity cap (≤60 words of prose unless detail is asked for)", () => {
  beforeEach(() => mocks.load.mockReset());
  const long = Array.from({ length: 30 }, (_, i) => `מילה${i}`).join(" ");
  it("cuts long notes, keeps the headline and stays within the cap", () => {
    const capped = capProse({ headline: "מכירות החודש: 31,953 ₪, ירידה של 56% מול חודש שעבר.", notes: [long, long, long] });
    const words = countWords(capped.headline) + capped.notes.reduce((sum, note) => sum + countWords(note), 0);
    expect(words).toBeLessThanOrEqual(PROSE_WORD_CAP);
    expect(capped.headline).toContain("31,953");
    expect(capped.notes[0].endsWith("…")).toBe(true);
    expect(capProse({ headline: "x", notes: ["a", "b", "c", "d"] }, { visuals: 1 }).notes).toHaveLength(3);
  });
  it("cuts a long note at a sentence end, not mid-clause", () => {
    const note = `תאריך האספקה עבר. ${Array.from({ length: 30 }, (_, i) => `מילה${i}`).join(" ")}.`;
    expect(capProse({ headline: "x", notes: [note] }).notes[0]).toBe("תאריך האספקה עבר.");
  });
  it("leaves detailed answers alone when the user asked for detail", () => {
    expect(wantsDetail("תסביר בפירוט למה")).toBe(true);
    expect(capProse({ headline: "x", notes: [long, long, long] }, { detail: true }).notes).toHaveLength(3);
  });
});
