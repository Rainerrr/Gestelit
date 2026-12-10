import { describe, expect, it } from "vitest";
import {
  agingByCustomer,
  agingOf,
  applyFilters,
  computeFigures,
  daysLate,
  parseFilters,
  sortCustomers,
  type FinanceDoc,
} from "@/app/purchasing/finance/_components/finance-model";
import { customerSheet, documentsSheet, exportFilterWords } from "@/app/purchasing/finance/_components/finance-export";
import { contextLine, dockVerdict, labelFor, notSynced, syncStatus, tableState, when } from "@/app/admin/settings/sync/_components/sync-model";

const NOW = Date.parse("2026-12-10T10:00:00Z");
const DAY = 86_400_000;
const iso = (offsetDays: number) => new Date(NOW + offsetDays * DAY).toISOString();

const doc = (over: Partial<FinanceDoc>): FinanceDoc => ({
  kind: "customer_invoice",
  bina_id: over.bina_id ?? Math.random().toString(36).slice(2),
  document_no: "1001",
  party_code: 1,
  party_name: "דפוס א",
  document_at: iso(-40),
  due_at: iso(-10),
  total_amount: 1000,
  open_amount: 1000,
  currency_group: "ILS",
  date_quality: "valid",
  related_work_order_id: 91018,
  related_delivery_no: null,
  salesperson: null,
  synced_at: iso(0),
  ...over,
});

describe("open invoices model (spec §5.16)", () => {
  it("ages by the due moment like the view: current, 1–30, 31–60, 61–90, 90+", () => {
    expect(agingOf(doc({ due_at: iso(3) }), NOW)).toBe("current");
    expect(agingOf(doc({ due_at: iso(-1) }), NOW)).toBe("1-30");
    expect(agingOf(doc({ due_at: iso(-45) }), NOW)).toBe("31-60");
    expect(agingOf(doc({ due_at: iso(-75) }), NOW)).toBe("61-90");
    expect(agingOf(doc({ due_at: iso(-200) }), NOW)).toBe("90+");
    expect(agingOf(doc({ due_at: null }), NOW)).toBeNull();
    expect(agingOf(doc({ date_quality: "suspicious" }), NOW)).toBeNull();
    expect(daysLate(doc({ due_at: iso(-45) }), NOW)).toBe(45);
    expect(daysLate(doc({ due_at: iso(2) }), NOW)).toBeNull();
  });

  it("figures equal the sums of the lists they filter, and keep bad dates and other currencies out", () => {
    const docs = [
      doc({ bina_id: "a", due_at: iso(-10), open_amount: 100 }),
      doc({ bina_id: "b", due_at: iso(3), open_amount: 50 }),
      doc({ bina_id: "c", due_at: iso(20), open_amount: 25, party_code: 2, party_name: "לקוח ב" }),
      doc({ bina_id: "d", due_at: null, open_amount: 10 }),
      doc({ bina_id: "e", date_quality: "suspicious", open_amount: 999 }),
      doc({ bina_id: "f", currency_group: "USD", open_amount: 7 }),
    ];
    const figures = computeFigures(docs, NOW);
    expect(figures.total).toBe(185);
    expect(figures.overdue).toBe(100);
    expect(figures.week).toBe(50);
    expect(figures.undated).toBe(10);
    expect(figures.badDateCount).toBe(1);
    expect(figures.otherCurrencyCount).toBe(1);
    expect(figures.aging.current).toBe(75);

    const overdueRows = applyFilters(docs, { status: "overdue", aging: null, customer: null, q: "" }, NOW);
    expect(overdueRows.map((row) => row.bina_id)).toEqual(["a"]);
    const weekRows = applyFilters(docs, { status: "week", aging: null, customer: null, q: "" }, NOW);
    expect(weekRows.reduce((sum, row) => sum + (row.open_amount ?? 0), 0)).toBe(figures.week);

    const customers = agingByCustomer(docs, NOW);
    expect(customers.reduce((sum, row) => sum + row.total, 0)).toBe(figures.total);
    const first = customers.find((row) => row.code === 1)!;
    expect(first.buckets["1-30"]).toBe(100);
    expect(first.maxDaysLate).toBe(10);
    expect(sortCustomers(customers, "total", "desc")[0].code).toBe(1);
  });

  it("searches customer, document and job numbers, and parses URL filters", () => {
    const docs = [doc({ bina_id: "a", party_name: "קרטונית בע\"מ" }), doc({ bina_id: "b", document_no: "5555", related_work_order_id: 77 })];
    expect(applyFilters(docs, { status: null, aging: null, customer: null, q: "קרטונית" }, NOW)).toHaveLength(1);
    expect(applyFilters(docs, { status: null, aging: null, customer: null, q: "5555" }, NOW)).toHaveLength(1);
    expect(parseFilters(new URLSearchParams("status=overdue&aging=31-60&customer=12&q=%20x%20"))).toEqual({ status: "overdue", aging: "31-60", customer: 12, q: "x" });
    expect(parseFilters(new URLSearchParams("status=bogus&aging=1000"))).toEqual({ status: null, aging: null, customer: null, q: "" });
  });

  it("exports a finance-grade sheet: typed columns, real dates, totals only on money", () => {
    const sheet = documentsSheet([doc({ bina_id: "a" }), doc({ bina_id: "b", date_quality: "suspicious" })], NOW);
    const types = Object.fromEntries(sheet.columns.map((column) => [column.key, column.type]));
    expect(types).toMatchObject({ document_no: "id", due_at: "date", open: "money", days_late: "integer", pka: "id" });
    expect(sheet.columns.filter((column) => column.sum).map((column) => column.key)).toEqual(["open"]);
    expect(sheet.rows[1].due_at).toBeNull();
    expect(String(sheet.rows[1].note)).toContain("תאריך חשוד");
    const summary = customerSheet(agingByCustomer([doc({})], NOW));
    expect(summary.name).toBe("סיכום לפי לקוח");
    expect(summary.rows[0]["1-30"]).toBe(1000);
  });

  it("the sheet's open-money SUBTOTAL equals the on-screen total: suspicious-date and non-₪ rows are blank", () => {
    const docs = [
      doc({ bina_id: "a", open_amount: 100 }),
      doc({ bina_id: "b", due_at: null, open_amount: 10 }),
      doc({ bina_id: "c", date_quality: "suspicious", open_amount: 999 }),
      doc({ bina_id: "d", currency_group: "USD", open_amount: 7 }),
      doc({ bina_id: "e", open_amount: 0, paid_status: "paid" }),
    ];
    const rows = documentsSheet(docs, NOW).rows;
    expect(rows.map((row) => row.open)).toEqual([100, 10, null, null, 0]);
    const sheetSum = rows.reduce((sum, row) => sum + (typeof row.open === "number" ? row.open : 0), 0);
    expect(sheetSum).toBe(computeFigures(docs, NOW).total);
    expect(String(rows[3].note)).toContain("USD");
  });
});

describe("BINA sync model (spec §5.17)", () => {
  const now = new Date(NOW);
  it("says one business sentence: on time, or late with who to call", () => {
    const fresh = syncStatus({ tables: [], summary: { latest: new Date(NOW - 20 * 60_000).toISOString() }, logs: [] }, now);
    expect(fresh.headline.tone).toBe("neutral");
    expect(fresh.headline.text).toContain("בזמן");
    const late = syncStatus({ tables: [], summary: { latest: new Date(NOW - 3 * 3_600_000).toISOString() }, logs: [] }, now);
    expect(late.headline.tone).toBe("due");
    expect(late.headline.text).toContain("מאחר 3 שע׳");
    expect(late.headline.text).toContain("ליאור");
    expect(syncStatus({ tables: [], logs: [] }, now).headline.tone).toBe("late");
  });

  it("names failed and stale tables in business words, and lists never-synced data", () => {
    const payload = {
      tables: [
        { source_table: "HeshbonitRashi", row_count: 1, last_row_synced_at: iso(0), freshness_status: "stale" },
        { source_table: "TnuotMlay", row_count: 0, last_row_synced_at: null, freshness_status: "empty" },
        { source_table: "DFHazmRashi", row_count: 10, last_row_synced_at: iso(0), freshness_status: "ok" },
      ],
      logs: [{ id: "1", synced_at: iso(0), created_at: iso(0), results: { MishloahRashi: { error: "timeout" }, DFHazmRashi: { upserted: 10 } } }],
      summary: { latest: new Date(NOW - 10 * 60_000).toISOString() },
    };
    const status = syncStatus(payload, now);
    expect(status.details[0].text).toContain("משלוחים");
    expect(status.details[1].text).toContain("חשבוניות לקוחות");
    expect(notSynced(payload).map((item) => item.what)).toContain("תנועות מלאי");
    expect(notSynced(payload)[0].what).toBe("קבלות מחשבשבת");
    expect(tableState({ freshness_status: "ok" })).toBeNull();
    expect(labelFor("Hovot")).toBe("חובות ויתרות");
    // The context line carries the cadence only; the verdict and its tone stay in the status line.
    expect(contextLine(payload, now).text).toMatch(/^סנכרון כל שעה · ריצה אחרונה /);
    expect(contextLine(payload, now).text).not.toMatch(/מאחר|בזמן/);
    expect(contextLine(payload, now).tone).toBe("neutral");
  });

  it("groups never-sent tables into one business line after the known gaps; no log → 'נתונים עד', not a run", () => {
    const empty = ["SqlLogins", "MishloahRashi", "DFHazmMontage", "DFMlay", "TnuotMlay", "HeshbonitNigrar"].map((source_table) => ({
      source_table, row_count: 0, last_row_synced_at: null, freshness_status: "empty",
    }));
    const items = notSynced({ tables: empty });
    expect(items).toHaveLength(5);
    const grouped = items[4];
    expect(grouped.what).toBe("6 נתונים לא נשלחו מ-BINA");
    // Business data first; logins and per-stage / line tables last.
    expect(grouped.meaning.startsWith("משלוחים, מלאי ועוד 4")).toBe(true);
    expect(grouped.tech).toBe(true);
    const latest = new Date(NOW - 30 * 60_000).toISOString();
    const fallback = contextLine({ tables: [], logs: [], summary: { latest } }, now).text;
    expect(fallback).toContain("נתונים עד");
    expect(fallback).not.toContain("ריצה אחרונה");
  });

  it("writes BINA times like finance and weekly (9.12 20:34), and gives the dock the page's own words", () => {
    expect(when("2026-12-09T18:34:00Z", now)).toBe("9.12 20:34");
    expect(when("2025-12-09T18:34:00Z", now)).toBe("9.12.2025 20:34");
    const empty = Array.from({ length: 18 }, (_, index) => ({ source_table: `T${index}`, row_count: 0, last_row_synced_at: null, freshness_status: "empty" }));
    const late = dockVerdict({ tables: empty, summary: { latest: new Date(NOW - 4 * 3_600_000 - 60_000).toISOString() } }, now);
    expect(late).toBe("מאחר 4 שע׳");
    expect(dockVerdict({ tables: empty, summary: { latest: new Date(NOW - 10 * 60_000).toISOString() } }, now)).toBe("18 נתונים לא נשלחו");
    expect(dockVerdict({ tables: [], summary: { latest: new Date(NOW - 10 * 60_000).toISOString() } }, now)).toBeNull();
    expect(dockVerdict({ tables: [] }, now)).toBe("BINA לא מסונכרן");
  });
});

describe("open invoices export name (§3.7)", () => {
  it("adds the active filters to the file name, so a filtered export never shares the unfiltered name", () => {
    expect(exportFilterWords({ status: null, aging: null, q: "" })).toBeNull();
    expect(exportFilterWords({ status: "overdue", aging: null, q: "" })).toBe("באיחור");
    expect(exportFilterWords({ status: null, aging: "31-60", q: "" }, "דפוס א")).toBe("גיל חוב 31–60 דפוס א");
    expect(exportFilterWords({ status: "week", aging: null, q: "9101" })).toBe("לפירעון השבוע 9101");
  });
});
