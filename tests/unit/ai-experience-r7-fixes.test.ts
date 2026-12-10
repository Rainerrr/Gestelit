import { describe, expect, it, vi } from "vitest";

/** Round 7 (AI experience): sales inactivity table, imports final "—", preview columns, prose, header chips, memory. */
vi.mock("@/lib/supabase/client", () => ({ createServiceSupabase: () => { throw new Error("no database in unit tests"); } }));

import { fetchInactiveCustomersForViewer, inactiveHeadline, inactivityDaysFromQuestion, isInactivityPlan } from "@/lib/ai/tables/sales-inactive";
import { parseStoredSalesSpec, runSalesActivityTable, salesActivityArtifact, salesActivityWorkbook, boardRow } from "@/lib/ai/tables/sales-activity-table";
import { buildTable, tableArtifact } from "@/lib/ai/tables/registry";
import { chooseColumns, currencySplitColumns, questionNames } from "@/components/ai/table-preview";
import { repeatsTableRows, tidyHeadline, tidyNotes } from "@/lib/ai/answer-prose";
import { headerChipsForScreen } from "@/lib/ai/screen-registry";
import { salesAnswerShape } from "@/components/sales/ai/ask-panel";
import { isActivityTable } from "@/components/sales/ai/ai-suggestions";
import { releaseCandidatesResult } from "@/lib/ai/tools/bina-tools";
import type { SalesQueryResult } from "@/lib/ai/query/sales-execute";
import type { AiTableColumn } from "@/lib/ai/tables/types";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const result = (rows: unknown[]): SalesQueryResult => ({ rows, freshness: null, scannedRows: rows.length, sourceTruncated: false, outputTruncated: false, source: "mart_sales_client_dormancy" });

describe("sales chat: customers without activity are a table of THOSE customers", () => {
  it("recognises the question and its window", () => {
    expect(inactivityDaysFromQuestion("אילו לקוחות לא קיבלו פעילות 60 יום? טבלה + אקסל")).toBe(60);
    expect(inactivityDaysFromQuestion("לקוחות בלי פעילות 3 חודשים")).toBe(90);
    expect(inactivityDaysFromQuestion("לקוחות רדומים")).toBe(60);
    expect(inactivityDaysFromQuestion("לקוחות שלא היה איתם קשר חודשיים")).toBe(60);
    expect(inactivityDaysFromQuestion("כמה פגישות היו החודש")).toBeNull();
    expect(inactivityDaysFromQuestion("לאילו לקוחות אין פגישה מתוכננת")).toBeNull();
    expect(isInactivityPlan({ dataset: "sales_customers", filters: [{ column: "last_human_contact_at", op: "is_null" }] })).toBe(true);
    expect(isInactivityPlan({ dataset: "sales_invoices", filters: [{ column: "invoice_at", op: "gte", value: "2026-01-01" }] })).toBe(false);
  });

  it("reads never-touched and quiet customers through the scoped query, never the active ones", async () => {
    const plans: unknown[] = [];
    const query = vi.fn(async (plan: unknown, viewer: { scope: string }) => {
      plans.push({ plan, scope: viewer.scope });
      const filter = (plan as { filters: Array<{ op: string }> }).filters[0];
      return filter.op === "is_null"
        ? result([{ customer_name: "מכון כושר", customer_code: 7023, account_manager: null, last_human_contact_at: null }])
        : result([
            { customer_name: "גלריה בנמל", customer_code: 7205, account_manager: "אבי", last_human_contact_at: "2026-03-24T10:00:00+00:00" },
            { customer_name: "בלי קוד", customer_code: null, account_manager: "אבי", last_human_contact_at: "2026-03-01T10:00:00+00:00" },
          ]);
    });
    const invoices = vi.fn(async () => [{ customer_name: "מכון כושר", customer_code: 7023, last_activity_at: null, last_invoice_at: "2026-11-05T11:00:00Z", invoice_count: 1, salesperson: null }]);
    const out = await fetchInactiveCustomersForViewer({ id: "u", scope: "team" }, 60, undefined, { query, invoices, today: "2026-12-10" });
    expect(out.rows.map((row) => row.customer_name)).toEqual(["מכון כושר", "גלריה בנמל"]);
    expect(out.rows[0]).toMatchObject({ last_activity_at: null, last_invoice_date: "2026-11-05", invoice_count: 1 });
    expect(out.rows[1]).toMatchObject({ days_since_activity: 261, salesperson: "אבי" });
    expect(out.since).toBe("2026-10-12");
    expect(plans).toEqual([
      expect.objectContaining({ scope: "team", plan: expect.objectContaining({ dataset: "sales_customers", filters: [{ column: "last_human_contact_at", op: "is_null" }] }) }),
      expect.objectContaining({ plan: expect.objectContaining({ filters: [{ column: "last_human_contact_at", op: "lt", value: "2026-10-12" }] }) }),
    ]);
    expect(invoices).toHaveBeenCalledWith([7023, 7205]);
  });

  it("is a stored v3 spec: a demoted manager gets their own customers; the artifact, title and file", async () => {
    expect(parseStoredSalesSpec({ v: 3, inactive: { days: 60 }, scope: "team" })).toEqual({ v: 3, inactive: { days: 60 }, scope: "team" });
    expect(() => parseStoredSalesSpec({ v: 3, inactive: { days: 0 }, scope: "team" })).toThrow("AI_TABLE_SPEC_INVALID");
    const query = vi.fn(async () => result([]));
    const ran = await runSalesActivityTable({ v: 3, inactive: { days: 60 }, scope: "team" }, { id: "u", canViewTeam: false }, undefined, { query, invoices: async () => [], today: "2026-12-10" });
    expect(ran.scope).toBe("personal");
    expect((query.mock.calls[0] as unknown[])[1]).toEqual({ id: "u", scope: "personal" });

    const rows = [{ customer_name: "גלריה בנמל", last_activity_at: "2026-03-24", days_since_activity: 261, salesperson: "אבי", last_invoice_date: null, invoice_count: 0, customer_code: 7205 }];
    const table = { spec: { v: 3 as const, inactive: { days: 60 }, scope: "team" as const }, scope: "team" as const, rows, truncated: false };
    const artifact = salesActivityArtifact(table, { id: id(1) });
    expect(artifact).toMatchObject({ title: "לקוחות בלי פעילות 60 יום", kind: "sales_inactive", totalRows: 1, downloadUrl: `/api/sales/ai/tables/${id(1)}?format=xlsx` });
    expect(artifact.columns.map((column) => column.label)).toEqual(["לקוח", "פעילות אחרונה", "ימים בלי פעילות", "מנהל תיק", "חשבונית אחרונה", "חשבוניות", "קוד לקוח"]);
    expect(isActivityTable(artifact)).toBe(false);
    const book = salesActivityWorkbook(table, { generatedBy: "דנה", freshness: "2026-12-10T08:00:00Z" });
    expect(book.details).toMatchObject({ title: "לקוחות בלי פעילות 60 יום", generatedBy: "דנה", freshness: "2026-12-10T08:00:00Z", rowCount: 1 });
    expect(book.sheets[0].note).toBeUndefined();
  });

  it("headline first: the count and the never-touched, in Hebrew", () => {
    const row = (last: string | null) => ({ customer_name: "x", last_activity_at: last, days_since_activity: null, salesperson: null, last_invoice_date: null, invoice_count: 0, customer_code: 1 });
    expect(inactiveHeadline([row(null), row(null), row(null), row("2026-03-01"), row("2026-04-01")], 60, "team")).toBe("5 לקוחות BINA בלי פעילות מתועדת ב-60 הימים האחרונים, 3 מהם בלי פעילות מתועדת בכלל.");
    expect(inactiveHeadline([], 60, "personal")).toBe("אין לקוחות שלך בלי פעילות מתועדת ב-60 הימים האחרונים.");
    const shape = salesAnswerShape("8 לקוחות לא קיבלו פעילות ב-60 יום.\n- גלריה בנמל 261 ימים\n- סטודיו קו ונייר 231 ימים\nרוב הלקוחות אצל רוני כהן.", true, "8 לקוחות BINA בלי פעילות מתועדת ב-60 הימים האחרונים, 3 מהם בלי פעילות מתועדת בכלל.");
    expect(shape.headline).toBe("8 לקוחות BINA בלי פעילות מתועדת ב-60 הימים האחרונים, 3 מהם בלי פעילות מתועדת בכלל.");
    expect(shape.notes).toEqual(["רוב הלקוחות אצל רוני כהן."]);
  });

  it("board file: no ILS invoice reads — (as on the board), never 0", () => {
    const row = boardRow({ name: "דנה", activities: 3, by_type: {}, by_outcome: {}, invoiced: [], overdue_follow_ups: 0 } as never);
    expect(row.invoiced_amount).toBeNull();
  });
});

describe("imports: an estimate is never shown as a final cost", () => {
  it("a file still at הערכה has — in the final columns, in the dock and the file", () => {
    const built = buildTable("get_landed_costs", {}, { files: [
      { reference: "יבוא-2026-02", status: "estimated", total_tons: 18, estimated: { total_ils: 67252.4, per_ton_ils: 3736.24 }, final: { total_ils: 67252.4, per_ton_ils: 3736.24 } },
      { reference: "יבוא-2026-01", status: "final", total_tons: 24, estimated: { total_ils: null, per_ton_ils: null }, final: { total_ils: 99293.6, per_ton_ils: 4137.23 } },
    ] })!;
    const artifact = tableArtifact(built, { id: id(2) });
    expect(artifact.previewRows[0]["final.per_ton_ils"]).toBeNull();
    expect(artifact.previewRows[1]["final.per_ton_ils"]).toBe(4137.23);
    expect(artifact.totals?.["final.total_ils"]).toBe(99293.6);
  });
});

describe("release: the answer uses the screen's own split", () => {
  it("ready = no BINA header blocker; the others name it", () => {
    const out = releaseCandidatesResult("get_new_bina_job_candidates", [
      { bina_id: "1", work_order_id: 1, customer_name: "א", title: "קטלוג", status_text: "1 . חדשה", bina_quantity: 100, due_at: null, synced_at: null, gestelit_job_id: null, gestelit_job_number: null, gestelit_planned_quantity: null, gestelit_completed_good: null },
      { bina_id: "2", work_order_id: 2, customer_name: "ב", title: "עלון", status_text: "1 . חדשה", bina_quantity: null, due_at: null, synced_at: null, gestelit_job_id: null, gestelit_job_number: null, gestelit_planned_quantity: null, gestelit_completed_good: null },
    ]);
    expect(out.data).toMatchObject({ waiting: 2, ready: 1, missingSetup: 1 });
    const built = buildTable("get_new_bina_job_candidates", {}, out.data)!;
    expect(built.title).toBe("ממתינות לשחרור");
    const artifact = tableArtifact(built, { id: id(3) });
    expect(artifact.columns.find((column) => column.key === "release_state")?.label).toBe("מצב לשחרור");
    expect(artifact.previewRows.map((row) => row.release_state)).toEqual(expect.arrayContaining(["מוכנה לשחרור", "חסרה כמות"]));
  });
});

describe("preview columns keep the asked measure", () => {
  it("supplier spend split by currency keeps both ₪ and $ columns", () => {
    const columns: AiTableColumn[] = [
      { key: "supplier_name", label: "ספק" }, { key: "supplier_role", label: "סיווג ספק" }, { key: "source", label: "מקור" },
      { key: "amount_ils", label: "סכום (₪)", type: "money" }, { key: "amount_usd", label: "סכום ($)", type: "money" },
      { key: "invoice_count", label: "חשבוניות", type: "integer" }, { key: "lines", label: "שורות", type: "integer" },
    ];
    expect(currencySplitColumns(columns)).toEqual([3, 4]);
    const sample = [{ supplier_name: "גטר", supplier_role: "חומר גלם", source: "יבוא", amount_ils: 25487.5, amount_usd: null, invoice_count: 3, lines: 8 }, { supplier_name: "אחים שחר", supplier_role: "חומר גלם", source: "מקומי", amount_ils: 12867.5, amount_usd: 2689.5, invoice_count: 2, lines: 5 }];
    const table = { id: id(4), kind: "supplier_summary", title: "הוצאה לפי ספק", columns, previewRows: sample, totalRows: 2, downloadUrl: "/x" };
    const shown = chooseColumns({ table, width: 300, widths: [120, 100, 60, 100, 90, 70, 50], question: "הוצאה לפי ספק", sample })!;
    expect(shown.map((column) => column.key)).toEqual(expect.arrayContaining(["supplier_name", "amount_ils", "amount_usd"]));
  });

  it("lamination lines keep date · supplier · item · quantity · amount", () => {
    const columns: AiTableColumn[] = [
      { key: "supplier", label: "ספק" }, { key: "invoice_at", label: "תאריך חשבונית", type: "date" }, { key: "invoice_no", label: "מס׳ חשבונית", type: "id" },
      { key: "item_name", label: "תיאור" }, { key: "quantity", label: "כמות", type: "decimal" }, { key: "unit_price", label: "מחיר יחידה", type: "unit_price" }, { key: "line_amount", label: "סכום", type: "money" },
    ];
    const sample = [{ supplier: "גטר", invoice_at: "2026-12-03", invoice_no: "3112", item_name: "למינציה מט 32 מיקרון", quantity: 5000, unit_price: 0.66, line_amount: 3300 }];
    const table = { id: id(5), kind: "purchase_lines", title: "רכש למינציה", columns, previewRows: sample, totalRows: 1, downloadUrl: "/x" };
    const shown = chooseColumns({ table, width: 360, widths: [100, 80, 60, 120, 60, 60, 70], question: "רכש למינציה", sample })!;
    expect(shown.map((column) => column.key)).toEqual(expect.arrayContaining(["invoice_at", "supplier", "item_name", "quantity", "line_amount"]));
  });

  it("grouped by item, size and supplier: the size is named but empty, so quantity shows instead", () => {
    expect(questionNames({ key: "width", label: "רוחב/מידה" }, "לפי פריט, מידה וספק")).toBe(true);
    const columns: AiTableColumn[] = [
      { key: "item_name", label: "פריט" }, { key: "width", label: "רוחב/מידה", derived: true }, { key: "thickness", label: "עובי (מיקרון)", type: "integer", derived: true },
      { key: "supplier_name", label: "ספק" }, { key: "unit", label: "יחידה" }, { key: "currency", label: "מטבע" }, { key: "lines", label: "שורות", type: "integer" },
      { key: "quantity", label: "כמות", type: "decimal" }, { key: "line_amount", label: "סכום", type: "money" }, { key: "avg_price", label: "מחיר ממוצע משוקלל", type: "unit_price" },
    ];
    const sample = [
      { item_name: "למינציה מט 32", width: null, thickness: 32, supplier_name: "נוי", unit: "מטר", currency: "ILS", lines: 4, quantity: 15500, line_amount: 11265, avg_price: 0.7268 },
      { item_name: "למינציה מט 32", width: null, thickness: 32, supplier_name: "גטר", unit: "מטר", currency: "ILS", lines: 3, quantity: 12500, line_amount: 9645, avg_price: 0.7716 },
    ];
    const table = { id: id(6), kind: "purchase_summary", title: "רכש למינציה", columns, previewRows: sample, totalRows: 2, downloadUrl: "/x" };
    const shown = chooseColumns({ table, width: 360, widths: [120, 70, 60, 90, 50, 50, 40, 70, 70, 80], question: "רכש למינציה לפי פריט, מידה וספק", sample })!.map((column) => column.key);
    expect(shown).toEqual(expect.arrayContaining(["item_name", "line_amount", "quantity", "supplier_name"]));
    expect(shown).not.toContain("width");
  });
});

describe("prose: the conclusion, not the range or what is missing", () => {
  it("drops a range between subject and colon, and a trailing span clause", () => {
    expect(tidyHeadline("צריכת נייר 1 בינואר 2022 עד 10 בדצמבר 2026: אופסט 80 גרם מוביל")).toBe("צריכת נייר: אופסט 80 גרם מוביל");
    expect(tidyHeadline("20 פק״עות מוכנות לשחרור, מהחדשה ביותר (6 בדצמבר 2026) ועד 11 בנובמבר 2026")).toBe("20 פק״עות מוכנות לשחרור");
    expect(tidyHeadline("20 מוכנות לשחרור מ-1 בנובמבר")).toBe("20 מוכנות לשחרור מ-1 בנובמבר");
  });
  it("drops 'not in the data' notes and notes that retype table rows", () => {
    expect(tidyNotes(["הסיבה לכך שעבודה תקועה לא מופיעה בנתונים.", "הדיווח האחרון לא נמצא בנתונים שנשלפו.", "3 מהעבודות בכריכה"])).toEqual(["3 מהעבודות בכריכה"]);
    expect(tidyNotes(["הנתונים מראים איפה כל עבודה נמצאת, אבל לא את סיבת העיכוב. העדר משמרת פעילה אינו מוכיח עצירה.", "הטווח הוא ברירת מחדל של חמש שנים קלנדריות עד היום.", "גטר זול ב-8%"])).toEqual(["גטר זול ב-8%"]);
    const rows = [{ metric: "לקוחות", w0: 12, w1: 9, diff: 3 }];
    expect(repeatsTableRows("לקוחות: 12 השבוע מול 9", rows)).toBe(true);
    expect(repeatsTableRows("כריכה 3, הדפסה 2, גימור 4, חיתוך 1, אריזה 2", rows)).toBe(true);
    expect(tidyNotes(["לקוחות: 12 השבוע מול 9", "הגידול בא מלקוח אחד"], { tableRows: rows })).toEqual(["הגידול בא מלקוח אחד"]);
  });
});

describe("page header: at most one ✦ chip beside the nudge", () => {
  it("returns one chip, honouring exclusions", () => {
    const context = { role: "admin" as const, counts: { late: 6, rows: 10 }, filters: {} };
    const chips = headerChipsForScreen("today", context, { nudge: true, exclude: (chip) => chip.id === "since-yesterday" });
    expect(chips.length).toBeLessThanOrEqual(1);
    expect(headerChipsForScreen("today", context, { nudge: "only" })).toEqual([]);
    expect(headerChipsForScreen("weekly", { role: "admin", counts: { incoming: 5 }, filters: {} })).toHaveLength(1);
  });
});

describe("memory: a note that is already there", () => {
  it("is recognised in the memory the model was given", async () => {
    const { alreadyRemembered } = await import("@/lib/ai/chat-orchestrator");
    const context = "\nPersonal memory of the signed-in user:\n# העדפות טבלה\n- 9.12.2026: תמיד שורת סיכום בטבלאות";
    expect(alreadyRemembered("תמיד שורת סיכום בטבלאות", context)).toBe(true);
    expect(alreadyRemembered("מיון לפי ספק", context)).toBe(false);
    expect(alreadyRemembered("תמיד שורת סיכום בטבלאות", "")).toBe(false);
  });
});
