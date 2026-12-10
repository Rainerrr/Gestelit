import { beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";

/** Round 6 (AI experience): one table that answers the question, headline first, ₪ labels, memory, history. */
const mocks = vi.hoisted(() => ({ create: vi.fn(), tool: vi.fn(), message: vi.fn(), save: vi.fn(), memoryWrites: [] as unknown[] }));
vi.mock("openai", () => ({ default: class { responses = { create: mocks.create }; } }));
vi.mock("@/lib/ai/audit", () => ({
  createAiSession: vi.fn(async () => "session-id"),
  getAiConversationHistory: vi.fn(async () => []),
  logAiMessage: mocks.message,
  logAiSecurityEvent: vi.fn(),
  logAiToolCall: vi.fn(),
  logAiUsage: vi.fn(),
}));
vi.mock("@/lib/ai/tools/bina-tools", () => ({
  aiToolDefinitions: [{ type: "function", name: "get_bina_weekly_snapshot", description: "", parameters: {} }],
  runAiTool: mocks.tool,
}));
vi.mock("@/lib/ai/tables/store", () => ({ saveTableExport: mocks.save, loadTableExport: vi.fn() }));
vi.mock("@/lib/ai/memory/chat-hooks", () => ({
  MEMORY_SOURCE: "הזיכרון שלי",
  memoryToolsForChat: () => [],
  openMemoryTurn: async () => ({
    rules: "",
    context: "",
    tools: [],
    handles: (name: string) => name === "memory_write",
    runJson: async () => JSON.stringify({ name: "memory_write", data: { saved: true }, rowCount: 1 }),
    written: [],
    writes: mocks.memoryWrites,
    used: () => mocks.memoryWrites.length > 0,
  }),
}));

import { runBinaAiChat } from "@/lib/ai/chat-orchestrator";
import { buildTable, compareWeeks, genericWorkbook, mergeBuilt, parseGenericSpec, tableArtifact, type BuiltTable } from "@/lib/ai/tables/registry";
import { pickTables, sameQueryShape, asksSeveralTables, type TurnTable } from "@/lib/ai/tables/select";
import { inactiveCustomerRows } from "@/lib/ai/tools/sales-table-tool";
import { bodyNotesWithTable, emptyResultFollowups, fixAgreement, tidyHeadline, tidyNotes } from "@/lib/ai/answer-prose";
import { toXlsxColumns } from "@/lib/ai/tables/columns";
import { buildWorkbook, buildWorkbookBuffer } from "@/lib/export/xlsx";
import { appendBullet, similarNotes } from "@/lib/ai/memory/core";
import { flattenMemoryPage } from "@/lib/ai/memory/flat";
import { createInMemoryMemoryStore } from "@/lib/ai/memory/store";
import { createMemoryService } from "@/lib/ai/memory/service";
import { chooseColumns } from "@/components/ai/table-preview";
import { salesActivityWorkbook } from "@/lib/ai/tables/sales-activity-table";
import { salesAnswerShape } from "@/components/sales/ai/ask-panel";

const OWNER = "11111111-1111-4111-8111-111111111111";
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const turn = (built: BuiltTable, tool: string, args: Record<string, unknown>, order: number): TurnTable => ({
  artifact: tableArtifact(built, { id: id(order + 1) }),
  attached: { built, tool, args },
  order,
});

const incoming = [
  { work_order_id: 91019, customer_name: "פסטיבל אור", title: "קטלוג", due_at: "2026-12-09", prepare: "prepare", material_state: "short_or_unknown", status_text: "4 . גימור", bina_quantity: 3000, received_at: "2026-12-07" },
  { work_order_id: 91035, customer_name: "דפוס", title: "עלון", due_at: "2026-12-11", prepare: "skip_sent", material_state: null, status_text: "נשלחה", bina_quantity: 100, received_at: "2026-12-07" },
];
const candidates = Array.from({ length: 20 }, (_, index) => ({ work_order_id: 91100 + index, customer_name: "לקוח", title: "עבודה", received_at: "2026-11-01", due_at: `2026-12-${String(20 - index).padStart(2, "0")}`, status_text: "חדשה" }));

describe("one table per answer (§4.5)", () => {
  const weekly = buildTable("get_bina_weekly_snapshot", { start: "2026-12-06" }, { incomingRows: incoming })!;
  const release = buildTable("get_new_bina_job_candidates", {}, candidates)!;
  const readinessA = buildTable("get_material_readiness", { work_order_id: 91019 }, [{ work_order_id: 91019, material_state: "short_or_unknown", short_or_unknown_item_count: 2 }])!;
  const readinessB = buildTable("get_material_readiness", { work_order_id: 91018 }, [{ work_order_id: 91018, material_state: "ready", short_or_unknown_item_count: 0 }])!;

  it("the week's incoming jobs win over the 20 release candidates and per-job readiness", () => {
    const shown = pickTables([turn(weekly, "get_bina_weekly_snapshot", { start: "2026-12-06" }, 0), turn(release, "get_new_bina_job_candidates", {}, 1), turn(readinessA, "get_material_readiness", { work_order_id: 91019 }, 2)], "מה נכנס השבוע ומה להכין");
    expect(shown.map((entry) => entry.artifact.title)).toEqual(["עבודות שנכנסו השבוע · מ-6.12.2026"]);
    expect(weekly.columns.map((column) => column.label)).toEqual(expect.arrayContaining(["פק״ע", "לקוח", "הכנה", "חומר"]));
    expect(weekly.rows[0].prepare).toBe("להכין");
    expect(weekly.rows[0].material_state).toBe("לא מאושר במלאי");
  });
  it("readiness read job by job merges into one titled table, deduped, re-run as one spec", () => {
    expect(sameQueryShape({ built: readinessA, tool: "get_material_readiness", args: { work_order_id: 91019 } }, { built: readinessB, tool: "get_material_readiness", args: { work_order_id: 91018 } })).toBe(true);
    const merged = mergeBuilt([readinessA, readinessB, readinessA], "get_material_readiness", [{ work_order_id: 91019 }, { work_order_id: 91018 }]);
    expect(merged.rows).toHaveLength(2);
    expect(merged.title).toBe("מוכנות חומר לפי פק״ע");
    expect(readinessA.title).not.toBe("תוצאות");
    const spec = parseGenericSpec({ v: 2, table: "material_readiness", tool: "get_material_readiness", args: { work_order_id: 91019 }, more: [{ work_order_id: 91018 }] });
    expect(spec?.more).toEqual([{ work_order_id: 91018 }]);
    expect(parseGenericSpec({ v: 2, table: "material_readiness", tool: "get_material_readiness", args: {}, more: [{ dataset: "x" }, "bad"] })).toBeNull();
  });
  it("release candidates are titled as the screen's waiting list (never 'ready') and sorted by delivery date in the file too", () => {
    expect(release.title).toBe("ממתינות לשחרור");
    const dues = release.rows.map((row) => String(row.due_at));
    expect(dues).toEqual([...dues].sort());
  });
  it("analytics tables are named by what they hold, never 'תוצאות'", () => {
    expect(buildTable("query_analytics", { dataset: "work_orders" }, { plan: { groupBy: ["customer_name"], measures: [{ op: "count" }] }, rows: [{ customer_name: "א", m0: 2 }] })!.title).toBe("פק״עות לפי לקוח");
    expect(buildTable("get_open_purchase_requests", {}, [{ document_no: 1, supplier_name: "ספק" }])!.title).toBe("בקשות רכש פתוחות");
  });
  it("this week against last week is one comparison table, re-runnable as one spec", () => {
    const lastWeek = buildTable("get_bina_weekly_snapshot", { start: "2026-11-29" }, { incomingRows: [incoming[0]] })!;
    const table = compareWeeks([{ built: lastWeek, start: "2026-11-29" }, { built: weekly, start: "2026-12-06" }]);
    expect(table.title).toBe("השוואת עבודות שנכנסו · שבוע מ-6.12.2026 מול שבוע מ-29.11.2026");
    expect(table.rows[0]).toEqual({ metric: "עבודות שנכנסו", w0: 2, w1: 1, diff: 1 });
    expect(parseGenericSpec({ v: 2, table: "weekly_compare", tool: "get_bina_weekly_snapshot", args: { start: "2026-12-06", compare: "weeks" }, more: [{ start: "2026-11-29", compare: "weeks" }] })?.table).toBe("weekly_compare");
  });
  it("keeps several tables only when the question asks for several", () => {
    expect(asksSeveralTables("שתי טבלאות: לפי ספק ולפי לקוח")).toBe(true);
    expect(asksSeveralTables("טבלה של הרכש")).toBe(false);
    const both = pickTables([turn(weekly, "get_bina_weekly_snapshot", {}, 0), turn(release, "get_new_bina_job_candidates", {}, 1)], "שתי טבלאות: מה נכנס ומה מוכן לשחרור");
    expect(both).toHaveLength(2);
  });
});

describe("inactive customers: the asked rows, never the inverse", () => {
  const clients = [
    { customer_name: "פעיל", customer_code: 1, last_activity_at: "2026-12-01T08:00:00Z", last_invoice_at: null, invoice_count: 0, salesperson: "דנה" },
    { customer_name: "רדום", customer_code: 2, last_activity_at: "2026-08-31T10:00:00Z", last_invoice_at: "2026-09-01T11:00:00Z", invoice_count: 1, salesperson: "מאיה" },
    { customer_name: "מעולם לא", customer_code: 3, last_activity_at: null, last_invoice_at: null, invoice_count: 0, salesperson: null },
    { customer_name: "מקומי", customer_code: null, last_activity_at: null, last_invoice_at: null, invoice_count: 0, salesperson: null },
  ];
  it("lists BINA customers quiet for 60 days, never touched first", () => {
    const rows = inactiveCustomerRows(clients, 60, "2026-12-10");
    expect(rows.map((row) => row.customer_name)).toEqual(["מעולם לא", "רדום"]);
    expect(rows[1].days_since_activity).toBe(101);
    const table = buildTable("build_sales_activity_table", { mode: "inactive_customers", days: 60 }, { rows })!;
    expect(table.kind).toBe("sales_inactive");
    expect(table.title).toBe("לקוחות BINA בלי פעילות 60 יום");
    expect(table.columns.map((column) => column.label)).toEqual(expect.arrayContaining(["לקוח", "פעילות אחרונה", "ימים בלי פעילות", "מנהל תיק"]));
    const byCustomer = buildTable("build_sales_activity_table", { mode: "by_customer" }, { rows: [{ customer_name: "פעיל", count: 3 }] })!;
    expect(pickTables([turn(table, "build_sales_activity_table", { mode: "inactive_customers" }, 0), turn(byCustomer, "build_sales_activity_table", { mode: "by_customer" }, 1)], "אילו לקוחות BINA לא קיבלו פעילות מכירה 60 יום?")[0].artifact.title).toBe(table.title);
  });
});

describe("weekly incoming rows", () => {
  it("one row per job with prepare and readiness, jobs to prepare first", async () => {
    const { weeklyIncomingRows } = await vi.importActual<typeof import("@/lib/ai/tools/bina-tools")>("@/lib/ai/tools/bina-tools");
    const rows = await weeklyIncomingRows([
      { id: 2, customer: "ב", title: "x", received: "2026-12-07", due: "2026-12-08", quantity: 1, status: "נשלחה" },
      { id: 1, customer: "א", title: "y", received: "2026-12-07", due: "2026-12-12", quantity: 5, status: "1 . חדשה" },
    ], async (job) => (job === 1 ? "short_or_unknown" : null));
    expect(rows.map((row) => [row.work_order_id, row.prepare, row.material_state])).toEqual([[1, "prepare", "short_or_unknown"], [2, "skip_sent", null]]);
  });
});

describe("currency labels and the xlsx contract", () => {
  const files = [
    { reference: "יבוא-2026-02", supplier_name: "גטר", total_tons: 18, currency: "EUR", status: "estimated", estimated: { total_ils: 67252.4, per_ton_ils: 3736.24 }, final: { total_ils: null, per_ton_ils: null } },
    { reference: "יבוא-2026-01", supplier_name: "גטר", total_tons: 24, currency: "USD", status: "final", estimated: { total_ils: null, per_ton_ils: null }, final: { total_ils: 99293.6, per_ton_ils: 4137.23 } },
  ];
  it("landed cost is ₪ whatever the goods currency; enums translated; no mixed-currency note", async () => {
    const table = buildTable("get_landed_costs", {}, { files })!;
    const perTon = table.columns.find((column) => column.key === "estimated.per_ton_ils")!;
    expect(perTon).toMatchObject({ currency: "ILS", fixedCurrency: true, label: "הערכה · עלות לטון (₪)" });
    expect(table.rows.map((row) => row.status)).toEqual(["הערכה", "סופי"]);
    expect(table.currency).not.toBe("mixed");
    const artifact = tableArtifact(table, { id: id(9) });
    expect(artifact.note).not.toMatch(/מטבעות שונים/);
    const xlsx = toXlsxColumns(table.columns, { currency: "mixed" });
    expect(xlsx.find((column) => column.key === "final.total_ils")).toMatchObject({ currency: "ILS", sum: true });
    expect(xlsx.find((column) => column.key === "final.total_ils")?.currencyKey).toBeUndefined();
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await buildWorkbookBuffer(genericWorkbook(table, { v: 2, table: "landed_costs", tool: "get_landed_costs", args: {} }, { generatedBy: "יובל", freshness: "2026-12-09T18:52:00Z" })) as unknown as ArrayBuffer);
    const sheet = book.getWorksheet("פירוט")!;
    const header = sheet.getRow(1).values as string[];
    const col = header.indexOf("הערכה · עלות לטון (₪)");
    expect(sheet.getColumn(col).numFmt).toContain("₪");
    const details = book.getWorksheet("פרטים")!;
    const labels: string[] = [];
    details.eachRow((row) => labels.push(`${row.getCell(1).value}: ${row.getCell(2).value}`));
    expect(labels.join("\n")).toMatch(/הופק על ידי: יובל/);
    expect(labels.join("\n")).toMatch(/עדכניות BINA: 9\.12\.2026 20:52/);
  });
  it("mixed-currency totals never add the $ quantity into the ₪ row", () => {
    const book = buildWorkbook({ sheets: [{ name: "פירוט", columns: [{ key: "item", label: "פריט" }, { key: "quantity", label: "כמות", type: "decimal", sum: true }, { key: "currency", label: "מטבע" }, { key: "amount", label: "סכום", type: "money", sum: true, currencyKey: "currency" }], rows: [{ item: "א", quantity: 1000, currency: "ILS", amount: 10 }, { item: "ב", quantity: 75, currency: "USD", amount: 5 }] }] });
    const sheet = book.getWorksheet("פירוט")!;
    const ils = sheet.getRow(4);
    const usd = sheet.getRow(5);
    expect(String(ils.getCell(1).value)).toMatch(/₪/);
    expect(JSON.stringify(ils.getCell(2).value)).toMatch(/SUMPRODUCT.*ש״ח/);
    expect(JSON.stringify(usd.getCell(2).value)).toMatch(/SUMPRODUCT.*דולר/);
  });
  it("the sales AI file has a פרטים sheet with generated-by and freshness", () => {
    const spec = salesActivityWorkbook({ spec: { v: 2, board: { from: "2026-11-11", to: "2026-12-10" }, scope: "team" }, scope: "team", rows: [{ salesperson: "דנה", activities: 3 }], truncated: false }, { generatedBy: "מנהל", freshness: "2026-12-09T18:52:00Z" });
    expect(spec.details).toMatchObject({ generatedBy: "מנהל", freshness: "2026-12-09T18:52:00Z", rowCount: 1 });
    expect(spec.sheets.every((sheet) => !sheet.note)).toBe(true);
  });
});

describe("preview keeps the asked measure and the identity", () => {
  it("lamination lines: date · supplier · item · amount even when narrow", () => {
    const columns = [
      { key: "invoice_at", label: "תאריך", type: "date" as const },
      { key: "supplier", label: "ספק" },
      { key: "invoice_no", label: "מס׳ חשבונית", type: "id" as const },
      { key: "item_name", label: "פריט" },
      { key: "quantity", label: "כמות", type: "decimal" as const },
      { key: "unit_price", label: "מחיר יחידה", type: "unit_price" as const },
      { key: "line_amount", label: "סכום", type: "money" as const },
    ];
    const table = { id: id(3), kind: "purchase_lines", title: "רכש למינציה", columns, previewRows: [{ invoice_at: "2026-11-18", supplier: "גטר", invoice_no: "3111", item_name: "למינציה מט 32 מיקרון גליל", quantity: 1000, unit_price: 9.46, line_amount: 9460 }], totalRows: 1, downloadUrl: "/x" };
    const shown = chooseColumns({ table, width: 360, widths: [86, 100, 60, 120, 70, 80, 90], question: "רכש למינציה מינואר", sample: table.previewRows })!;
    expect(shown.map((column) => column.key)).toEqual(expect.arrayContaining(["invoice_at", "supplier", "item_name", "line_amount"]));
  });
  it("imports: the per-ton figure the chip asks about is always shown", () => {
    const table = buildTable("get_landed_costs", {}, { files: [{ reference: "יבוא-1", supplier_name: "גטר", total_tons: 18, estimated: { total_ils: 67252.4, per_ton_ils: 3736.24 }, final: { total_ils: 1, per_ton_ils: 2 } }] })!;
    const artifact = tableArtifact(table, { id: id(4) });
    const shown = chooseColumns({ table: artifact, width: 300, widths: artifact.columns.map(() => 100), question: "השוואת עלות לטון בין תיקי יבוא", sample: artifact.previewRows })!;
    expect(shown.map((column) => column.key)).toEqual(expect.arrayContaining(["reference", "estimated.per_ton_ils", "final.per_ton_ils"]));
  });
});

describe("prose clean-up", () => {
  it("drops a restated range, system wording and fixes agreement", () => {
    expect(tidyHeadline("1 בינואר 2022 עד 10 בדצמבר 2026 (ברירת מחדל): נייר אופסט 80 גרם הוא הסוג הנקנה ביותר")).toBe("נייר אופסט 80 גרם הוא הסוג הנקנה ביותר");
    expect(tidyHeadline("3 שורות אופסט (חשבונית ספק) מ-3 ספקים")).toBe("3 שורות אופסט מ-3 ספקים");
    expect(fixAgreement("שורת אחת של פריט · 1 שורות")).toBe("שורה אחת של פריט · שורה אחת");
    expect(tidyNotes(["הטווח נבחר לפי השאלה (מתחילת השנה).", "גטר זול ב-8% במט 32", "הוצאו 4 שורות של קרטון שאינן למינציה"], { tableNotes: ["הוצאו 4 שורות של קרטון שאינן למינציה. הנתונים מתעדכנים בכל הורדה."] })).toEqual(["גטר זול ב-8% במט 32"]);
  });
  it("with a table, typed rows in body never become text; short prose may stay as a note", () => {
    const body = "הלקוחות ללא פעילות:\n- אגודת הצלמים: לא נרשמה פעילות\n- מכון כושר פלוס: לא נרשמה פעילות\nשניים מהם קיבלו חשבונית החודש.";
    expect(bodyNotesWithTable(body, 3)).toEqual(["שניים מהם קיבלו חשבונית החודש."]);
    expect(bodyNotesWithTable("הלקוחות:\n- א\n- ב\n- ג", 3)).toEqual([]);
    expect(bodyNotesWithTable("שניים מהם קיבלו חשבונית.\nאין להם איש מכירות.", 3)).toEqual(["שניים מהם קיבלו חשבונית.", "אין להם איש מכירות."]);
    expect(emptyResultFollowups({ procurementSearch: true })).toEqual(["הרחיבו לשנה", "חפשו בספק במקום בפריט"]);
  });
});

describe("sales answers with a table: headline first", () => {
  it("first sentence is the headline, typed rows dropped, ≤3 notes", () => {
    const shape = salesAnswerShape("**נרשמו 102 פעילויות בצוות.** רוני כהן מובילה עם 55.\n- רוני כהן 55\n- מאיה לוי 13\nאחריה מאיה לוי עם 13.", true);
    expect(shape.headline).toBe("נרשמו 102 פעילויות בצוות.");
    expect(shape.notes).toEqual(["רוני כהן מובילה עם 55.", "אחריה מאיה לוי עם 13."]);
    expect(salesAnswerShape("טקסט", false)).toEqual({});
  });
});

describe("memory: one note per preference, no repeated date", () => {
  it("a note the model dated itself is stored once, and a similar note replaces the old one", () => {
    const first = appendBullet("", "10.12.2026: בטבלאות רכש תמיד שורת סיכום", new Date("2026-12-10T10:00:00Z"));
    expect(first.body).toBe("- 10.12.2026: בטבלאות רכש תמיד שורת סיכום");
    expect(similarNotes("בכל טבלת רכש תמיד להוסיף שורת סיכום", "בטבלאות רכש תמיד שורת סיכום")).toBe(true);
    const next = appendBullet(first.body, "תמיד שורת סיכום בטבלאות רכש", new Date("2026-12-11T10:00:00Z"));
    expect(next.body.split("\n")).toEqual(["- 11.12.2026: תמיד שורת סיכום בטבלאות רכש"]);
    expect(next.replaced).toBe("בטבלאות רכש תמיד שורת סיכום");
    expect(similarNotes("הלקוח גטר משלם שוטף+60", "בטבלאות רכש תמיד שורת סיכום")).toBe(false);
  });
  it("a preference saved again on another page replaces the older wording there (one line per preference)", async () => {
    const store = createInMemoryMemoryStore();
    const memory = createMemoryService(store);
    const actor = { userId: OWNER, source: "chat" as const };
    await memory.write(actor, { title: "העדפות טבלאות רכש", kind: "topic", append: "בכל טבלת רכש תמיד להוסיף שורת סיכום" });
    await memory.write(actor, { title: "עליי", kind: "about_me", append: "- 10.12.2026: 10.12.2026: בטבלאות רכש תמיד שורת סיכום" });
    const result = await memory.write(actor, { title: "עליי", append: "תמיד שורת סיכום בטבלאות רכש" });
    expect(result.previousBody).toContain("שורת סיכום");
    const bodies = [...store.rows.values()].map((page) => page.body).join("\n");
    expect(bodies.match(/שורת סיכום/g)).toHaveLength(1);
  });
  it("an old line with a doubled date shows its text without the date", () => {
    const [item] = flattenMemoryPage({ id: "p", title: "עליי", kind: "about_me", body: "- 10.12.2026: 10.12.2026: בטבלאות רכש תמיד שורת סיכום" });
    expect(item.text).toBe("בטבלאות רכש תמיד שורת סיכום");
    expect(item.savedOn).toBe("10.12.2026");
    expect(item.group).toBe("prefs");
  });
});

describe("orchestrator: headline → table → notes, one table, memory reply", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.memoryWrites.length = 0;
    vi.stubEnv("OPENAI_API_KEY", "test-only-not-a-real-key");
    vi.stubEnv("OPENAI_MODEL", "test-model");
    mocks.message.mockResolvedValue("message-id");
    mocks.save.mockImplementation(async () => ({ id: id(77) }));
  });
  const answerJson = (fields: Record<string, unknown>) => ({ id: "final", status: "completed", output: [], output_text: JSON.stringify({ headline: "", body: "", notes: [], caveat: null, scope_label: "", followup: null, actions: [], confidence: "exact", filtersUsed: { domain: null, search: null, limit: null, dateRange: null, entities: null }, ...fields }) });

  it("shows only the table that answers, keeps the headline when the model wrote body, drops typed rows", async () => {
    const weekly = buildTable("get_bina_weekly_snapshot", {}, { incomingRows: incoming })!;
    const release = buildTable("get_new_bina_job_candidates", {}, candidates)!;
    const events: Array<{ type: string; tables?: unknown[] }> = [];
    mocks.tool
      .mockResolvedValueOnce({ name: "get_bina_weekly_snapshot", data: {}, rowCount: 2, sources: [], table: tableArtifact(weekly, { id: id(1) }), attached: { built: weekly, tool: "get_bina_weekly_snapshot", args: {} } })
      .mockResolvedValueOnce({ name: "get_new_bina_job_candidates", data: {}, rowCount: 20, sources: [], table: tableArtifact(release, { id: id(2) }), attached: { built: release, tool: "get_new_bina_job_candidates", args: {} } });
    mocks.create
      .mockResolvedValueOnce({ id: "calls", status: "completed", output: [{ type: "function_call", name: "get_bina_weekly_snapshot", arguments: "{}", call_id: "c1" }, { type: "function_call", name: "get_new_bina_job_candidates", arguments: "{}", call_id: "c2" }] })
      .mockResolvedValueOnce(answerJson({ headline: "", body: "השבוע נכנסו 2 עבודות, אחת להכנה.\n- 91019 פסטיבל אור\n- 91035 דפוס", notes: [] }));
    const answer = await runBinaAiChat({ identity: OWNER, role: "admin", message: "מה נכנס השבוע ומה להכין", onEvent: (event) => events.push(event) });
    expect(answer.tables.map((table) => table.id)).toEqual([id(1)]);
    expect(answer.headline).toBe("השבוע נכנסו 2 עבודות, אחת להכנה.");
    expect(answer.notes.join(" ")).not.toMatch(/91019/);
    expect(answer.answer).not.toMatch(/91035 דפוס/);
    const lastTableEvent = events.filter((event) => event.type === "table").at(-1)!;
    expect(lastTableEvent.tables).toHaveLength(1);
  });

  it("nothing found: no empty table, the follow-up widens to a year", async () => {
    const empty = { id: id(5), title: "רכש", columns: [], previewRows: [], totalRows: 0, downloadUrl: "/x", followups: ["אותה טבלה לפי ספק"] };
    mocks.tool.mockResolvedValueOnce({ name: "build_purchase_table", data: {}, rowCount: 0, sources: [], table: empty });
    mocks.create
      .mockResolvedValueOnce({ id: "calls", status: "completed", output: [{ type: "function_call", name: "build_purchase_table", arguments: "{}", call_id: "c1" }] })
      .mockResolvedValueOnce(answerJson({ headline: "לא נמצאו שורות רכש של שמפניה ורודה מתחילת 2026" }));
    const answer = await runBinaAiChat({ identity: OWNER, role: "admin", message: "כל הרכש של שמפניה ורודה + אקסל" });
    expect(answer.tables).toEqual([]);
    expect(answer.followups).toEqual(["הרחיבו לשנה", "חפשו בספק במקום בפריט"]);
  });

  it("a memory-only turn reads as one line with an undo, never a contradiction", async () => {
    mocks.memoryWrites.push({ pageId: id(8), title: "עליי", text: "בטבלאות רכש תמיד שורת סיכום", created: false, previousBody: "- 09.12.2026: משהו", replaced: null });
    mocks.create
      .mockResolvedValueOnce({ id: "calls", status: "completed", output: [{ type: "function_call", name: "memory_write", arguments: "{}", call_id: "m1" }] })
      .mockResolvedValueOnce(answerJson({ headline: "שמרתי בזיכרון: בטבלאות רכש תמיד שורת סיכום.", notes: ["אשמור, אבל הטבלה עדיין לא תומכת בזה."] }));
    const answer = await runBinaAiChat({ identity: OWNER, role: "admin", message: "תזכור: תמיד שורת סיכום" });
    expect(answer.headline).toBe('נשמר בזיכרון: "בטבלאות רכש תמיד שורת סיכום"');
    expect(answer.notes).toEqual(["כל טבלה כבר כוללת שורת סיכום וגיליון סיכום."]);
    expect(answer.actions[0]).toEqual({ kind: "memory_undo", pageId: id(8), previousBody: "- 09.12.2026: משהו", created: false });
  });
});
