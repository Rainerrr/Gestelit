import { beforeEach, describe, expect, it, vi } from "vitest";

/** P7 (admin spec §4.4, §4.5, §4.8): answer contract, streaming, chips and nudges. Fakes only, no paid calls. */
const mocks = vi.hoisted(() => ({ create: vi.fn(), tool: vi.fn(), message: vi.fn(), session: vi.fn(), security: vi.fn() }));
vi.mock("openai", () => ({ default: class { responses = { create: mocks.create }; } }));
vi.mock("@/lib/ai/audit", () => ({
  createAiSession: mocks.session,
  getAiConversationHistory: vi.fn(async () => []),
  logAiMessage: mocks.message,
  logAiSecurityEvent: mocks.security,
  logAiToolCall: vi.fn(),
  logAiUsage: vi.fn(),
}));
vi.mock("@/lib/ai/tools/bina-tools", () => ({
  aiToolDefinitions: [{ type: "function", name: "get_open_debts", description: "", parameters: {} }, { type: "function", name: "build_purchase_table", description: "", parameters: {} }],
  runAiTool: mocks.tool,
}));

import { runBinaAiChat, validateActions, composeAnswerText, type AiChatEvent } from "@/lib/ai/chat-orchestrator";
import { chipsForScreen, discoveryLine, stageLabel } from "@/lib/ai/screen-registry";
import { nudgeForScreen } from "@/lib/ai/nudges";
import { sanitizeScreenContext } from "@/lib/ai/screen-context";
import { salesActivityPlan } from "@/lib/ai/tools/sales-table-tool";
import { runLabourTable } from "@/lib/ai/tools/labour-tools";
import { jobRows, reportRow, scrapByStation, sessionRow } from "@/lib/ai/tools/production-tools";
import { filterHistory } from "@/components/ai/assistant-history";
import { ownedDomain, parseOwnedDomain } from "@/lib/ai/saved-reports";
import { applyProcurementAnswerGuards, PURCHASE_ORDER_WARNING } from "@/lib/ai/procurement-answer-guards";

const OWNER = "11111111-1111-4111-8111-111111111111";
const TABLE_ID = "22222222-2222-4222-8222-222222222222";
const table = {
  id: TABLE_ID, kind: "open_debts", title: "חשבוניות פתוחות", columns: [{ key: "party_name", label: "שם" }, { key: "document_no", label: "מס׳ מסמך", type: "id" }],
  previewRows: [{ party_name: "דפוס כהן", document_no: "5001" }], totalRows: 1, downloadUrl: `/api/admin/ai/tables/${TABLE_ID}?format=xlsx`,
  followups: ["רשימה לגבייה לפי לקוח (הערכה)", "חוב לקוחות לפי גיל חוב"],
};
const final = (over: Record<string, unknown> = {}) => ({
  id: "final", status: "completed", output: [],
  output_text: JSON.stringify({
    headline: "חשבונית אחת פתוחה של דפוס כהן, 1,200 ₪ (הערכה)", body: "", notes: ["עברה פירעון לפני 38 ימים"], caveat: "הערכה לפי סימון שולם",
    scope_label: "חשבוניות פתוחות · דפוס כהן", followup: "מה עוד פתוח אצל דפוס כהן?",
    actions: [
      { kind: "open", entity: "invoice", id: "5001", screen: null, params: [], label: "פתיחת 5001" },
      { kind: "open", entity: "invoice", id: "9999", screen: null, params: [], label: "חשבונית שלא נקראה" },
      { kind: "filter_page", entity: null, id: null, screen: "finance", params: [{ key: "q", value: "דפוס כהן" }], label: "סינון המסך" },
      { kind: "filter_page", entity: null, id: null, screen: "labor", params: [], label: "מסך שאסור" },
    ],
    confidence: "exact", filtersUsed: { domain: null, search: null, limit: null, dateRange: null, entities: null }, ...over,
  }),
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("OPENAI_API_KEY", "test-only-not-a-real-key");
  vi.stubEnv("OPENAI_MODEL", "test-model");
  mocks.session.mockResolvedValue("session-id");
  mocks.message.mockResolvedValue("message-id");
  mocks.tool.mockResolvedValue({ name: "get_open_debts", data: { table: { shownToUser: true } }, rowCount: 1, sources: ["mart_bina_finance_transactions"], citations: [], table });
  mocks.create
    .mockResolvedValueOnce({ id: "calls", status: "completed", output: [{ type: "function_call", name: "build_purchase_table", arguments: '{"preset":"lamination"}', call_id: "c1" }] })
    .mockResolvedValueOnce(final());
});

describe("answer contract (§4.5)", () => {
  it("returns headline, notes, caveat, scope, ≤3 follow-ups and validated actions; streams stages and the table before the answer", async () => {
    const events: AiChatEvent[] = [];
    const answer = await runBinaAiChat({ identity: OWNER, role: "purchasing", message: "רשימה לגבייה באקסל", label: "רשימה לגבייה (הערכה)", onEvent: (event) => events.push(event) });
    expect(answer.headline).toBe("חשבונית אחת פתוחה של דפוס כהן, 1,200 ₪ (הערכה)");
    expect(answer.notes).toEqual(["עברה פירעון לפני 38 ימים"]);
    expect(answer.scope).toEqual({ label: "חשבוניות פתוחות · דפוס כהן" });
    expect(answer.followups).toEqual(["מה עוד פתוח אצל דפוס כהן?", "רשימה לגבייה לפי לקוח (הערכה)", "חוב לקוחות לפי גיל חוב"]);
    // open: only ids seen this turn; filter_page: only screens the role can open (purchasing has finance, not labor).
    expect(answer.actions).toEqual([
      { kind: "open", entity: "invoice", id: "5001", label: "פתיחת 5001" },
      { kind: "filter_page", screen: "finance", params: { q: "דפוס כהן" }, label: "סינון המסך" },
      { kind: "save_report", tableId: TABLE_ID },
    ]);
    expect(answer.answer).toContain("**חשבונית אחת פתוחה");
    expect(events.map((event) => event.type)).toEqual(["stage", "stage_done", "table"]);
    expect(events[0]).toEqual({ type: "stage", tool: "build_purchase_table", label: "בונה טבלת רכש" });
    // A table request reads up to the table row cap; the tool gets the server identity and role.
    expect(mocks.tool).toHaveBeenCalledWith("build_purchase_table", { preset: "lamination" }, expect.objectContaining({ identity: OWNER, role: "purchasing", tableIntent: true, maxRows: 500 }));
    // The label becomes the session title and the user turn's metadata (A7).
    expect(mocks.session).toHaveBeenCalledWith(expect.objectContaining({ initialMessage: "רשימה לגבייה (הערכה)" }));
    expect(mocks.message).toHaveBeenNthCalledWith(1, expect.objectContaining({ role: "user", metadata: { label: "רשימה לגבייה (הערכה)" } }));
    expect(mocks.message).toHaveBeenLastCalledWith(expect.objectContaining({ role: "assistant", sessionPatch: { has_table: true }, metadata: expect.objectContaining({ headline: answer.headline, tables: [table] }) }));
  });
  it("puts the new rules in the prompt and asks for the structured shape", async () => {
    await runBinaAiChat({ identity: OWNER, role: "admin", message: "שלום" });
    const call = mocks.create.mock.calls[0][0];
    expect(call.instructions).toContain("Do not restate rows or columns");
    expect(call.instructions).toContain("Currency is ILS unless the row says otherwise");
    expect(call.instructions).toContain("Never suggest an Excel limitation");
    expect(call.instructions).toContain("get_labour_table");
    expect(call.text.format.schema.required).toEqual(expect.arrayContaining(["headline", "notes", "caveat", "scope_label", "followup", "actions"]));
  });
  it("purchasing is told labour is restricted; no table intent keeps the 50-row chat cap", async () => {
    await runBinaAiChat({ identity: OWNER, role: "purchasing", message: "מה המצב?" });
    expect(mocks.create.mock.calls[0][0].instructions).toContain("RESTRICTED HR DATA: attendance, hours");
    expect(mocks.tool.mock.calls[0][2]).not.toHaveProperty("maxRows");
  });
  it("a long text answer (a draft) renders as text, not a headline", async () => {
    mocks.create.mockReset().mockResolvedValue(final({ body: "שלום,\n\nנשמח לעדכון.", notes: [], actions: [] }));
    const answer = await runBinaAiChat({ identity: OWNER, role: "admin", message: "נסח מייל לספק" });
    expect(answer.headline).toBeUndefined();
    expect(answer.answer).toContain("נשמח לעדכון");
  });
  it("stage failures are streamed and the answer still completes", async () => {
    mocks.tool.mockRejectedValueOnce(new Error("boom"));
    const events: AiChatEvent[] = [];
    await runBinaAiChat({ identity: OWNER, role: "admin", message: "טבלה", onEvent: (event) => events.push(event) });
    expect(events.map((event) => event.type)).toEqual(["stage", "stage_failed"]);
  });
  it("composeAnswerText joins headline, body, notes and caveat for WhatsApp", () => {
    expect(composeAnswerText({ headline: "כותרת", notes: ["א", "ב"], caveat: "הערכה" })).toBe("**כותרת**\n\n- א\n- ב\n\n_הערכה_");
  });
  it("validateActions drops malformed params and invented ids", () => {
    expect(validateActions([{ kind: "filter_page", screen: "jobs", params: [{ key: "status", value: "late" }, { key: "1bad", value: "x" }, { key: "q", value: "<script>" }], label: "באיחור" }], "admin", new Set())).toEqual([{ kind: "filter_page", screen: "jobs", params: { status: "late" }, label: "באיחור" }]);
    expect(validateActions([{ kind: "open", entity: "job", id: "91018", label: "x" }], "admin", new Set())).toEqual([]);
  });
  it("the purchase-order warning appears only when the question is about orders", () => {
    const base = { answer: "נמצאו הזמנות רכש", couldNotVerify: [] as string[] };
    const evidence = { ranges: [], toolNames: ["get_procurement_analysis"], purchasingOnly: true };
    expect(applyProcurementAnswerGuards(base, { ...evidence, question: "כמה למינציה קנינו?" }).couldNotVerify).toEqual([]);
    expect(applyProcurementAnswerGuards(base, { ...evidence, question: "מה מצב הזמנות הרכש?" }).couldNotVerify).toEqual([PURCHASE_ORDER_WARNING]);
  });
});

describe("chips per screen (§4.4)", () => {
  it("today: count-gated, ≤3 live + 1 export, labels without glyphs", () => {
    const chips = chipsForScreen("today", { role: "admin", counts: { late: 3, rows: 20 }, filters: {} });
    expect(chips.map((chip) => chip.label)).toEqual(["3 עבודות באיחור: למה ואיפה תקועות", "מה השתנה מאתמול", "מכירות החודש מול חודש שעבר", "תור העבודה לאקסל"]);
    expect(chips.at(-1)?.kind).toBe("export");
    expect(chips.every((chip) => !chip.label.includes("✦"))).toBe(true);
    expect(chipsForScreen("today", { role: "admin", counts: { late: 0 }, filters: {} }).map((chip) => chip.id)).not.toContain("late-why");
  });
  it("never offers what the role's tools cannot do (A6)", () => {
    // Decision Q2: Hila sees estimated debt on חשבוניות פתוחות, so the finance chips are hers too.
    expect(chipsForScreen("finance", { role: "purchasing", counts: { rows: 5 }, filters: {} }).filter((chip) => chip.kind !== "export").map((chip) => chip.requires)).toEqual(["get_open_debts", "get_open_debts"]);
    expect(chipsForScreen("attendance", { role: "purchasing", counts: {}, filters: {} })).toEqual([]);
    expect(chipsForScreen("finance", { role: "admin", counts: {}, filters: {} }).map((chip) => chip.requires)).toEqual(["get_open_debts", "get_open_debts"]);
  });
  it("purchasing chips follow the page search", () => {
    expect(chipsForScreen("purchasing", { role: "purchasing", counts: {}, filters: {}, q: "מגרסה" }).map((chip) => chip.label)).toEqual(['כל הרכש של "מגרסה" + אקסל', 'מתי קנינו "מגרסה" ומאיזה ספק']);
    expect(chipsForScreen("purchasing", { role: "purchasing", counts: {}, filters: {} }).map((chip) => chip.id)).toEqual(["purchase-alerts", "lamination", "price-supplier"]);
  });
  it("complaints and users: no AI chips; no 'סכם לי' fallback", () => {
    expect(chipsForScreen("complaints", { role: "admin", counts: {}, filters: {} })).toEqual([]);
    expect(chipsForScreen("users", { role: "admin", counts: { rows: 4 }, filters: {} })).toEqual([]);
    expect(chipsForScreen(null, { role: "admin", counts: { rows: 4 }, filters: {} }).map((chip) => chip.kind)).toEqual(["export"]);
    expect(JSON.stringify(chipsForScreen(null, { role: "admin", counts: {}, filters: {} }))).not.toContain("סכם");
  });
  it("discovery line and stage labels", () => {
    expect(discoveryLine("jobs", "admin")).toMatch(/^כאן אפשר לבקש: /);
    expect(discoveryLine("complaints", "admin")).toBeNull();
    expect(stageLabel("build_purchase_table")).toBe("בונה טבלת רכש");
    expect(stageLabel("get_late_or_risky_work_orders")).toBe("קורא עבודות באיחור מ-BINA");
    expect(stageLabel("unknown_tool")).toBe("קורא נתונים");
  });
});

describe("nudges (§4.4)", () => {
  it("only past the threshold, for roles with the tool", () => {
    expect(nudgeForScreen("today", { role: "admin", counts: { late: 3, noShift: 1 } })?.text).toBe("3 עבודות באיחור, 1 בלי משמרת. להציג למה? ›");
    expect(nudgeForScreen("today", { role: "admin", counts: { late: 0 } })).toBeNull();
    expect(nudgeForScreen("finance", { role: "sales", counts: { overdue: 4 } })).toBeNull();
    expect(nudgeForScreen("finance", { role: "purchasing", counts: { overdue: 4 } })?.text).toContain("4 חשבוניות עברו פירעון");
    expect(nudgeForScreen("finance", { role: "admin", counts: { overdue: 4, overdueSum: 12400 } })?.text).toContain("12,400 ₪");
    expect(nudgeForScreen("purchasing", { role: "purchasing", counts: { missingUnit: 7 } })?.text).toBe("7 שורות בלי יחידה · לייצא לבדיקה ›");
  });
});

describe("screen context (§4.3)", () => {
  it("admits counts, table and selection and caps the size", () => {
    const clean = sanitizeScreenContext({ screen: "jobs", title: "עבודות", counts: { late: 3 }, table: { kind: "jobs", params: { status: "late" }, rowCount: 3 }, selection: [{ type: "job", id: "1", label: "91018" }], token: "secret" });
    expect(clean).toMatchObject({ counts: { late: 3 }, table: { kind: "jobs", params: { status: "late" }, rowCount: 3 }, selection: [{ type: "job", id: "1", label: "91018" }] });
    expect(clean).not.toHaveProperty("token");
    const huge = sanitizeScreenContext({ screen: "x", visibleSummary: Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`k${i}`, "א".repeat(500)])) });
    expect(huge).not.toHaveProperty("visibleSummary");
    expect(JSON.stringify(huge).length).toBeLessThanOrEqual(6000);
  });
});

describe("tools (§4.6)", () => {
  it("sales activity per salesperson is a counted, team-scoped plan", () => {
    const { mode, plan } = salesActivityPlan({ mode: "by_salesperson", from: "2026-12-01", to: "2026-12-09" });
    expect(mode).toBe("by_salesperson");
    expect(plan).toMatchObject({ groupBy: ["salesperson"], measures: [{ op: "count" }], filters: [{ column: "event_at", op: "gte", value: "2026-12-01" }, { column: "event_at", op: "lte", value: "2026-12-09" }] });
    expect(salesActivityPlan({ mode: "list" }).plan.columns).toContain("raw_note");
  });
  it("labour refuses every role without HR access, before reading anything", async () => {
    const result = await runLabourTable({ view: "worker_day" }, { role: "purchasing", maxRows: 50 });
    expect(result).toMatchObject({ rowCount: 0, data: { error: "HR_FORBIDDEN" } });
    expect(mocks.security).not.toHaveBeenCalled();
  });
  it("production rows: current/next station, due state, auto-closed sessions, open minutes", () => {
    const today = "2026-12-09";
    const rows = jobRows({ rows: [{
      job: { job_number: "91018", customer_name: "כהן", due_date: "2026-12-04" },
      jobItems: [{ plannedQuantity: 100, wipDistribution: [
        { position: 1, stationName: "חיתוך", goodReported: 100, scrapReported: 0, hasActiveSession: false },
        { position: 2, stationName: "כריכה", goodReported: 20, scrapReported: 0, hasActiveSession: false },
        { position: 3, stationName: "אריזה", goodReported: 0, scrapReported: 0, hasActiveSession: false },
      ] }],
      overdue: true, dueToday: false, needsSetup: false, good: 20, planned: 100, scrap: 1, percent: 21, activeSessionCount: 0,
    }] } as never, today);
    expect(rows[0]).toMatchObject({ job_number: "91018", due_state: "באיחור 5 ימ׳", days_late: 5, current_station: "כריכה", route_position: "2/3", next_station: "אריזה", completion_percent: 0.21 });
    const session = sessionRow({ startedAt: "a", endedAt: "b", jobNumber: "1", stationName: "ח", workerName: "ע", durationSeconds: 7200, productionTimeSeconds: 5400, setupTimeSeconds: 900, stoppageTimeSeconds: 900, totalGood: 95, totalScrap: 5, forcedClosedAt: "x" } as never);
    expect(session).toMatchObject({ gross_hours: 2, net_hours: 1.5, scrap_pct: 0.05, closed_note: "נסגרה אוטומטית" });
    expect(scrapByStation([session, { ...session, good: 5, scrap: 5 }])[0]).toMatchObject({ station_name: "ח", sessions: 2, good: 100, scrap: 10 });
    const report = reportRow({ type: "malfunction", status: "open", created_at: "2026-12-09T08:00:00Z", station: { name: "חיתוך" }, report_reason: { label_he: "תקלת להב" } } as never, new Date("2026-12-09T09:30:00Z"));
    expect(report).toMatchObject({ report_type: "תקלה", report_status: "פתוחה", station_name: "חיתוך", reason: "תקלת להב", open_minutes: 90 });
  });
});

describe("history and saved (§4.9)", () => {
  const rows = [
    { id: "1", label: "שיחה חדשה", startedAt: "2026-12-09T08:00:00Z" },
    { id: "2", label: "רכש למינציה", screen: "רכש", startedAt: "2026-12-08T08:00:00Z", hasTable: true },
    { id: "3", label: "עבודות באיחור", screen: "עבודות", startedAt: "2026-11-01T08:00:00Z" },
  ];
  it("hides empty conversations and filters by text, table, week and screen", () => {
    const now = Date.parse("2026-12-09T12:00:00Z");
    expect(filterHistory(rows, { q: "", chips: new Set(), now }).map((row) => row.id)).toEqual(["2", "3"]);
    expect(filterHistory(rows, { q: "למינ", chips: new Set(), now }).map((row) => row.id)).toEqual(["2"]);
    expect(filterHistory(rows, { q: "", chips: new Set(["table"]), now }).map((row) => row.id)).toEqual(["2"]);
    expect(filterHistory(rows, { q: "", chips: new Set(["week"]), now }).map((row) => row.id)).toEqual(["2"]);
    expect(filterHistory(rows, { q: "", chips: new Set(["screen"]), screen: "עבודות", now }).map((row) => row.id)).toEqual(["3"]);
  });
  it("encodes ownership in the domain and never parses a seed as owned", () => {
    expect(parseOwnedDomain(ownedDomain(OWNER))).toEqual({ ownerId: OWNER, tableId: null });
    expect(parseOwnedDomain(ownedDomain(OWNER, TABLE_ID))).toEqual({ ownerId: OWNER, tableId: TABLE_ID });
    expect(parseOwnedDomain("purchasing")).toBeNull();
    expect(parseOwnedDomain(`user:${OWNER}:table:not-a-uuid`)).toBeNull();
  });
});
