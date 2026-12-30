import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ create: vi.fn(), tool: vi.fn() }));
vi.mock("openai", () => ({ default: class { responses = { create: mocks.create }; } }));
vi.mock("@/lib/ai/audit", () => ({
  createAiSession: vi.fn(async () => "session-id"),
  getAiConversationHistory: vi.fn(async () => []),
  logAiMessage: vi.fn(async () => "message-id"),
  logAiSecurityEvent: vi.fn(),
  logAiToolCall: vi.fn(),
  logAiUsage: vi.fn(),
}));
vi.mock("@/lib/ai/tools/bina-tools", () => ({ aiToolDefinitions: [], runAiTool: mocks.tool }));
import { runBinaAiChat } from "@/lib/ai/chat-orchestrator";
import { applyProcurementAnswerGuards, procurementRangeFromResult, PURCHASE_ORDER_WARNING } from "@/lib/ai/procurement-answer-guards";

type ToolResult = { name: string; data: unknown; rowCount: number; sources: string[]; freshness?: string };
type Case = {
  id: string; role: "admin" | "purchasing"; question: string; screen: Record<string, unknown>;
  modelToolCalls: Array<{ name: string; arguments: Record<string, unknown> }>;
  expectToolArgs?: Record<string, Record<string, unknown>>; forbidToolArgs?: Record<string, string[]>;
  toolResults: Record<string, ToolResult>; recordedAnswers: Record<string, string>;
  expect: { startsWithRange?: boolean; mustInclude?: string[]; mustNotInclude?: string[]; mustMatch?: string; warnsAboutOrders?: boolean };
  grades: Record<string, boolean>;
};
const fixture = JSON.parse(readFileSync(path.resolve(__dirname, "../fixtures/ai-procurement/meeting-questions.json"), "utf8")) as { cases: Case[] };

function rangesOf(item: Case) {
  return Object.values(item.toolResults).flatMap((result) => { const range = procurementRangeFromResult(result.name, result.data); return range ? [range] : []; });
}
/** Deterministic grader for a (recorded) model answer after the server-side guards. */
function grade(item: Case, answer: string) {
  const ranges = rangesOf(item);
  const problems: string[] = [];
  if (item.expect.startsWithRange && !ranges.some((range) => answer.slice(0, 300).includes(range.label.split(" עד ")[0]))) problems.push("range not stated first");
  for (const text of item.expect.mustInclude ?? []) if (!answer.includes(text)) problems.push(`missing: ${text}`);
  for (const text of item.expect.mustNotInclude ?? []) if (answer.includes(text)) problems.push(`forbidden: ${text}`);
  if (item.expect.mustMatch && !new RegExp(item.expect.mustMatch).test(answer)) problems.push(`no match: ${item.expect.mustMatch}`);
  return problems;
}
function finalResponse(answer: string) {
  return { id: "final", status: "completed", output: [], output_text: JSON.stringify({ answer, sources: [], freshness: null, confidence: "exact", filtersUsed: { domain: "purchasing", search: null, limit: null, dateRange: null, entities: null }, suggestedNextAction: "בדיקת נתוני רכש", couldNotVerify: [] }) };
}
async function run(item: Case, answer: string) {
  mocks.create.mockReset();
  if (item.modelToolCalls.length)
    mocks.create.mockResolvedValueOnce({ id: "tools", status: "completed", output: item.modelToolCalls.map((call, index) => ({ type: "function_call", name: call.name, arguments: JSON.stringify(call.arguments), call_id: String(index) })) });
  mocks.create.mockResolvedValue(finalResponse(answer));
  mocks.tool.mockImplementation(async (name: string) => item.toolResults[name]);
  return runBinaAiChat({ identity: "regression", role: item.role, message: item.question, context: item.screen });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("OPENAI_API_KEY", "test-only-not-a-real-key");
  vi.stubEnv("OPENAI_MODEL", "test-model");
  vi.stubEnv("AI_MAX_TOOL_CALLS", "5");
});

describe("procurement prompt rules (owner p3-procurement-ai)", () => {
  it("carries every rule the meeting fixes depend on", async () => {
    await run(fixture.cases[0], "x");
    const instructions = String(mocks.create.mock.calls[0][0].instructions);
    for (const rule of [
      "the date range actually queried goes in scope_label", "מתחילת 2026 = from 2026-01-01",
      "invoice_count / invoiceCount", "never as חשבוניות",
      "search by the ITEM", "ספק שלא צוין בשאלה",
      "בקשת רכש, תעודת קליטה or חשבונית ספק", "NEVER call requests, receipts or invoices הזמנות",
      "אי אפשר לקבוע כמות מהנתונים הנוכחיים", "get_procurement_data_check",
      "supplier_role is based on BINA supplier groups and manual overrides",
      "SCREEN CONTEXT IS A HINT", "must NOT inherit the screen's date range",
      "translating or drafting a message for a supplier",
    ]) expect(instructions).toContain(rule);
    expect(instructions).not.toContain("Use the supplied screen context to tailor the answer");
    expect(String(mocks.create.mock.calls[0][0].input.at(-1).content)).toContain("Current app screen context (a hint; use only when the question refers to it or is ambiguous)");
  });
});

describe.each(fixture.cases.map((item) => [item.id, item] as const))("meeting question %s", (_id, item) => {
  it("calls the expected tools with the expected arguments and returns a guarded answer", async () => {
    const response = await run(item, item.recordedAnswers.good);
    const calls = mocks.tool.mock.calls as Array<[string, Record<string, unknown>]>;
    expect(calls.map(([name]) => name)).toEqual(item.modelToolCalls.map((call) => call.name));
    for (const [name, expected] of Object.entries(item.expectToolArgs ?? {}))
      expect(calls.find(([called]) => called === name)?.[1]).toMatchObject(expected);
    for (const [name, keys] of Object.entries(item.forbidToolArgs ?? {}))
      for (const key of keys) expect(calls.find(([called]) => called === name)?.[1]).not.toHaveProperty(key);
    expect(response.toolCalls.every((call) => call.rowCount >= 0)).toBe(true);
    expect(grade(item, response.answer)).toEqual([]);
    if (item.expect.warnsAboutOrders) expect(response.couldNotVerify).toContain(PURCHASE_ORDER_WARNING);
    if (!item.modelToolCalls.length) expect(response.answer).toBe(item.recordedAnswers.good);
  });
  it("grades every recorded answer as expected (the meeting's wrong answers fail)", () => {
    const ranges = rangesOf(item);
    for (const [key, expected] of Object.entries(item.grades)) {
      const guarded = applyProcurementAnswerGuards({ answer: item.recordedAnswers[key], couldNotVerify: [] }, { ranges, toolNames: item.modelToolCalls.map((call) => call.name), purchasingOnly: true });
      expect({ key, pass: grade(item, guarded.answer).length === 0 }).toEqual({ key, pass: expected });
    }
  });
});

describe("range guard on a model answer that forgets the range", () => {
  it("prepends the queried range from the tool result", async () => {
    const item = fixture.cases[0];
    const response = await run(item, "**למינציה מט:** 11 חשבוניות (19 שורות).");
    expect(response.answer.startsWith("**טווח הנתונים: 1 בינואר 2026 עד 9 בדצמבר 2026** (תאריך הסיום הוא ברירת מחדל (היום))")).toBe(true);
  });
  it("adds the purchase-order warning to the meeting's 'direct orders' answer", async () => {
    const item = fixture.cases.find((entry) => entry.id === "direct-orders-from-noy")!;
    const response = await run(item, item.recordedAnswers.meeting);
    expect(response.couldNotVerify).toContain(PURCHASE_ORDER_WARNING);
  });
});
