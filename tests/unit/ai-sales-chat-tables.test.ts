import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  calls: vi.fn(), create: vi.fn(), personal: vi.fn(), team: vi.fn(), query: vi.fn(), save: vi.fn(),
  session: vi.fn(), message: vi.fn(), tool: vi.fn(), usage: vi.fn(), security: vi.fn(),
}));
vi.mock("@/lib/data/sales-followups", () => ({ fetchOpenSalesFollowUps: mocks.calls }));
vi.mock("openai", () => ({ default: class { responses = { create: mocks.create }; } }));
vi.mock("@/lib/data/sales-log", () => ({ fetchSalesSummary: mocks.team, fetchSalesUserDashboard: mocks.personal }));
vi.mock("@/lib/ai/query/sales-execute", () => ({ runSalesAnalyticsQuery: mocks.query, runSalesBusinessQuery: mocks.query }));
vi.mock("@/lib/ai/tables/store", () => ({ saveTableExport: mocks.save }));
vi.mock("@/lib/ai/audit", () => ({ createAiSession: mocks.session, logAiMessage: mocks.message, logAiToolCall: mocks.tool, logAiUsage: mocks.usage, logAiSecurityEvent: mocks.security }));
vi.mock("@/lib/ai/memory/chat-hooks", () => ({
  MEMORY_SOURCE: "ai_memory",
  openMemoryTurn: vi.fn(async () => ({ rules: "", context: "", tools: [], handles: () => false, runJson: vi.fn(), used: () => false })),
}));
import { runSalesChat } from "@/lib/data/sales-chat";

const USER = "11111111-1111-4111-8111-111111111111";
const TABLE_ID = "22222222-2222-4222-8222-222222222222";
const summary = { todayCount: 1, weekCount: 2, openFollowUps: 0, overdueFollowUps: 0, topClients: [], analytics: { filteredCount: 2, funnel: {}, eventMix: [], currencies: [], reps: [], opportunities: [], dataQuality: {}, isTruncated: false } };
const answer = { answer: "רשמת שתי פעילויות מול תג בנובמבר", confidence: "exact", evidence: [], filtersUsed: [], suggestedNextAction: "לחזור לתג", suggestedQuestions: ["מה הלאה?", "מתי חוזרים?"], couldNotVerify: [] };
const listing = { dataset: "sales_activity", columns: ["event_at", "event_type", "customer_name", "raw_note"], filters: [{ column: "customer_name", op: "contains", value: "תג" }, { column: "event_at", op: "gte", value: "2026-11-01" }, { column: "event_at", op: "lte", value: "2026-11-30" }], orderBy: { column: "event_at", direction: "desc" }, limit: 200 };
const rows = [
  { event_at: "2026-11-20T09:00:00Z", event_type: "meeting", customer_name: "תג", raw_note: "פגישה על קטלוג" },
  { event_at: "2026-11-03T09:00:00Z", event_type: "call", customer_name: "תג", raw_note: "שיחה" },
];
const input = { message: "מה רשמתי מול תג בנובמבר?", salesUserId: USER, salesperson: "יובל", canViewTeam: false };
const call = (plan: unknown) => ({ id: "call-1", usage: { input_tokens: 10, output_tokens: 2 }, output: [{ type: "function_call", name: "query_sales_activity", call_id: "q1", arguments: JSON.stringify(plan) }] });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("OPENAI_API_KEY", "unit-test-only");
  vi.stubEnv("OPENAI_MODEL", "test-model");
  mocks.calls.mockResolvedValue(null);
  mocks.personal.mockResolvedValue(summary);
  mocks.team.mockResolvedValue(summary);
  mocks.session.mockResolvedValue("33333333-3333-4333-8333-333333333333");
  mocks.message.mockResolvedValue("message-id");
  mocks.save.mockResolvedValue({ id: TABLE_ID, expiresAt: "2026-12-10T10:00:00Z" });
  mocks.query.mockResolvedValue({ rows, scannedRows: 2, sourceTruncated: false, outputTruncated: false, freshness: null, source: "mart_sales_activity_scoped" });
});

describe("sales chat activity report (A5)", () => {
  it("tells the model to map a report request to query_sales_activity by customer and event_at range", async () => {
    mocks.create.mockResolvedValue({ id: "r", output: [], output_text: JSON.stringify(answer) });
    await runSalesChat(input);
    const instructions = mocks.create.mock.calls[0][0].instructions as string;
    expect(instructions).toContain("ACTIVITY REPORTS");
    expect(instructions).toMatch(/customer_name contains X and event_at gte/);
  });
  it("turns an activity listing into a downloadable table stored for the asking user", async () => {
    mocks.create.mockResolvedValueOnce(call(listing)).mockResolvedValueOnce({ id: "r2", output_text: JSON.stringify(answer) });
    const result = await runSalesChat(input);
    expect(mocks.save).toHaveBeenCalledWith({ ownerUserId: USER, kind: "sales_activity", spec: { v: 1, plan: expect.objectContaining({ dataset: "sales_activity", limit: 200 }), scope: "personal" } });
    expect(result.tables).toHaveLength(1);
    expect(result.tables[0]).toMatchObject({ id: TABLE_ID, title: "פעילויות שנרשמו · תג", totalRows: 2, downloadUrl: `/api/sales/ai/tables/${TABLE_ID}?format=xlsx` });
    expect(result.tables[0].previewRows[0]).toMatchObject({ event_type: "פגישה", raw_note: "פגישה על קטלוג" });
    // The model sees the query rows (as before) but never the artifact.
    expect(JSON.stringify(mocks.create.mock.calls[1][0].input)).not.toContain(TABLE_ID);
  });
  it("re-reads at the export limit when the model's own limit cut the list", async () => {
    mocks.query.mockResolvedValueOnce({ rows: rows.slice(0, 1), scannedRows: 2, sourceTruncated: false, outputTruncated: true, freshness: null, source: "mart_sales_activity_scoped" });
    mocks.create.mockResolvedValueOnce(call({ ...listing, limit: 1 })).mockResolvedValueOnce({ id: "r2", output_text: JSON.stringify(answer) });
    const result = await runSalesChat(input);
    expect(mocks.query).toHaveBeenCalledTimes(2);
    expect(mocks.query.mock.calls[1][0]).toMatchObject({ limit: 200 });
    expect(mocks.query.mock.calls[1][1]).toEqual({ id: USER, scope: "personal" });
    expect(result.tables[0].totalRows).toBe(2);
  });
  it("builds a table for a grouped count too (never claimed without one), but none on WhatsApp", async () => {
    mocks.create.mockResolvedValueOnce(call({ dataset: "sales_activity", groupBy: ["customer_name"], measures: [{ op: "count" }] })).mockResolvedValueOnce({ id: "r2", output_text: JSON.stringify(answer) });
    const grouped = (await runSalesChat(input)).tables;
    expect(grouped).toHaveLength(1);
    expect(grouped[0].columns.map((column) => column.label)).toEqual(["לקוח", "פעילויות"]);
    mocks.save.mockClear();
    mocks.create.mockResolvedValueOnce(call(listing)).mockResolvedValueOnce({ id: "r3", output_text: JSON.stringify(answer) });
    expect((await runSalesChat({ ...input, memorySource: "whatsapp" })).tables).toEqual([]);
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("answers without a table when saving the table fails", async () => {
    mocks.save.mockRejectedValue(new Error("db down"));
    mocks.create.mockResolvedValueOnce(call(listing)).mockResolvedValueOnce({ id: "r2", output_text: JSON.stringify(answer) });
    const result = await runSalesChat(input);
    expect(result.tables).toEqual([]);
    expect(result.answer).toBe(answer.answer);
  });
});

describe("sales chat audit (same tables as the admin orchestrator)", () => {
  it("logs the session, user turn, tool call, usage and answer", async () => {
    mocks.create.mockResolvedValueOnce(call(listing)).mockResolvedValueOnce({ id: "r2", usage: { input_tokens: 5, output_tokens: 7 }, output_text: JSON.stringify(answer) });
    const result = await runSalesChat(input);
    expect(mocks.session).toHaveBeenCalledWith(expect.objectContaining({ sessionId: null, adminIdentity: USER, metadataRole: "sales_chat", model: "test-model", metadata: { channel: "chat", scope: "personal" } }));
    expect(mocks.message).toHaveBeenNthCalledWith(1, expect.objectContaining({ role: "user", content: input.message }));
    expect(mocks.tool).toHaveBeenCalledWith(expect.objectContaining({ toolName: "query_sales_activity", params: listing, rowCount: 2, messageId: "message-id" }));
    expect(mocks.usage).toHaveBeenCalledTimes(2);
    expect(mocks.message).toHaveBeenLastCalledWith(expect.objectContaining({ role: "assistant", content: answer.answer, metadata: expect.objectContaining({ tables: result.tables, scope: "personal" }) }));
    expect(result.sessionId).toBe("33333333-3333-4333-8333-333333333333");
  });
  it("logs a failed query with its error code", async () => {
    mocks.query.mockRejectedValueOnce(new Error("AI_QUERY_PLAN_INVALID"));
    mocks.create.mockResolvedValueOnce(call(listing)).mockResolvedValueOnce({ id: "r2", output_text: JSON.stringify(answer) });
    await runSalesChat(input);
    expect(mocks.tool).toHaveBeenCalledWith(expect.objectContaining({ toolName: "query_sales_activity", errorCode: "AI_QUERY_PLAN_INVALID" }));
  });
  it("continues an owned session and starts a new one when the id is foreign", async () => {
    mocks.create.mockResolvedValue({ id: "r", output: [], output_text: JSON.stringify(answer) });
    mocks.session.mockRejectedValueOnce(new Error("AI session not found")).mockResolvedValueOnce("44444444-4444-4444-8444-444444444444");
    const result = await runSalesChat({ ...input, sessionId: "55555555-5555-4555-8555-555555555555" });
    expect(mocks.session.mock.calls[0][0].sessionId).toBe("55555555-5555-4555-8555-555555555555");
    expect(mocks.session.mock.calls[1][0].sessionId).toBeNull();
    expect(result.sessionId).toBe("44444444-4444-4444-8444-444444444444");
  });
  it("never fails the answer when audit writes fail", async () => {
    mocks.session.mockRejectedValue(new Error("db down"));
    mocks.create.mockResolvedValue({ id: "r", output: [], output_text: JSON.stringify(answer) });
    const result = await runSalesChat(input);
    expect(result.answer).toBe(answer.answer);
    expect(result).not.toHaveProperty("sessionId");
    expect(mocks.message).not.toHaveBeenCalled();
  });
  it("records a blocked write command as a security event", async () => {
    await expect(runSalesChat({ ...input, message: "תעדכן בבינה שהלקוח שילם" })).rejects.toThrow("SALES_AI_REQUEST_BLOCKED");
    expect(mocks.security).toHaveBeenCalledWith(expect.objectContaining({ eventType: "sales_blocked_prompt", severity: "blocked" }));
    expect(mocks.create).not.toHaveBeenCalled();
  });
});

describe("sales chat: customers without activity (R7, §0.2(e))", () => {
  const typed = { ...answer, answer: "8 לקוחות לא קיבלו פעילות.\n- גלריה בנמל 261 ימים\n- סטודיו קו ונייר 231 ימים\nרוב הלקוחות אצל רוני כהן." };
  it("answers with the table of those customers and a deterministic headline, in the viewer's scope", async () => {
    mocks.query.mockImplementation(async (plan: { dataset: string; filters?: Array<{ op: string }> }) =>
      plan.dataset !== "sales_customers"
        ? { rows: [], scannedRows: 0, sourceTruncated: false, outputTruncated: false, freshness: null, source: "x" }
        : plan.filters?.[0]?.op === "is_null"
          ? { rows: [{ customer_name: "מרכז הספורט עמק", customer_code: 7203, account_manager: "רוני כהן", last_human_contact_at: null }], scannedRows: 1, sourceTruncated: false, outputTruncated: false, freshness: null, source: "mart_sales_client_dormancy" }
          : { rows: [{ customer_name: "גלריה בנמל", customer_code: 7205, account_manager: "אבי מזרחי", last_human_contact_at: "2026-03-24T10:00:00Z" }], scannedRows: 1, sourceTruncated: false, outputTruncated: false, freshness: null, source: "mart_sales_client_dormancy" });
    mocks.create.mockResolvedValue({ id: "r", output: [], output_text: JSON.stringify(typed) });
    const result = await runSalesChat({ ...input, canViewTeam: true, requestedScope: "team", message: "אילו לקוחות לא קיבלו פעילות 60 יום? טבלה + אקסל" });
    expect(mocks.query).toHaveBeenCalledWith(expect.objectContaining({ dataset: "sales_customers" }), { id: USER, scope: "team" }, expect.anything());
    expect(mocks.save).toHaveBeenCalledWith({ ownerUserId: USER, kind: "sales_activity", spec: { v: 3, inactive: { days: 60 }, scope: "team" } });
    expect(result.tables).toHaveLength(1);
    expect(result.tables[0]).toMatchObject({ title: "לקוחות בלי פעילות 60 יום", kind: "sales_inactive", totalRows: 2 });
    expect(result.tables[0].previewRows.map((row) => row.customer_name)).toEqual(["מרכז הספורט עמק", "גלריה בנמל"]);
    expect(result.headline).toBe("2 לקוחות BINA בלי פעילות מתועדת ב-60 הימים האחרונים, אחד מהם בלי פעילות מתועדת בכלל.");
    expect(mocks.create.mock.calls[0][0].instructions).toContain("INACTIVE CUSTOMERS");
  });
  it("other questions get no inactivity table", async () => {
    mocks.create.mockResolvedValue({ id: "r", output: [], output_text: JSON.stringify(answer) });
    const result = await runSalesChat(input);
    expect(result.tables).toEqual([]);
    expect(result).not.toHaveProperty("headline");
  });
});

it("uses the same scoped read for today's personal directory and the answer without leaking identifiers into model input", async () => {
  const row = { customer_name: "דפוס תג", customer_code: 139791, sales_user_id: USER,
    event_type: "meeting", event_at: "2026-12-01", next_action_date: "2026-12-09", follow_up_state: "today",
    raw_note: "פרטי", ai_next_action: "להציע מחיר" };
  const snapshot = { rows: [row], total: 1, dueToday: 1, overdue: 0, today: "2026-12-09" };
  const request = { ...input, canShowCalls: true, context: { pathname: "/sales/ai" }, message: "לאילו לקוחות צריך לחזור היום?" };
  mocks.calls.mockResolvedValue(snapshot);
  // Even an extra out-of-schema field supplied by a model can never populate the browser actions.
  mocks.create.mockResolvedValue({ id: "r", output: [], output_text: JSON.stringify({ ...answer, todayCalls: { rows: [{ ref: "bina:1" }] } }) });
  const result = await runSalesChat(request);
  expect(result.todayCalls).toEqual({ date: "2026-12-09", rows: [
    { name: row.customer_name, ref: "bina:139791", type: "meeting", eventAt: row.event_at, suggestedStep: "להציע מחיר" },
  ] });
  expect(result.answer).toEqual(answer.answer);
  expect(mocks.calls).toHaveBeenCalledTimes(1);
  expect(mocks.calls).toHaveBeenCalledWith({ salesUserId: USER, limit: 60 });
  expect(JSON.stringify(mocks.create.mock.calls)).not.toContain("139791");
  expect(JSON.stringify(mocks.message.mock.calls)).not.toContain("139791");
  for (const options of [
    { canShowCalls: false }, { canViewTeam: true, requestedScope: "team" as const }, { memorySource: "whatsapp" as const },
    { message: "איך היו המכירות?" }, { context: { pathname: "/sales/ai", selectedEntity: { clientRef: "bina:5" } } },
  ]) expect((await runSalesChat({ ...request, ...options })).todayCalls).toBeUndefined();
  for (const incomplete of [
    { total: 2 }, { rows: [{ ...row, sales_user_id: "another" }] }, { rows: [{ ...row, customer_code: null }] },
    { rows: [row, row], total: 2, dueToday: 2 }, { rows: [{ ...row, follow_up_state: "overdue" }] },
  ]) {
    mocks.calls.mockResolvedValueOnce({ ...snapshot, ...incomplete });
    expect((await runSalesChat(request)).todayCalls).toBeUndefined();
  }
});
