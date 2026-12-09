import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ create: vi.fn(), tool: vi.fn(), message: vi.fn() }));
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
  aiToolDefinitions: [{ type: "function", name: "build_purchase_table", description: "", parameters: {} }],
  runAiTool: mocks.tool,
}));
import { runBinaAiChat } from "@/lib/ai/chat-orchestrator";

const OWNER = "11111111-1111-4111-8111-111111111111";
const table = { id: "22222222-2222-4222-8222-222222222222", title: "רכש למינציה", columns: [{ key: "supplier", label: "ספק" }], previewRows: [{ supplier: "SECRET-ROW-VALUE" }], totalRows: 1, downloadUrl: "/api/admin/ai/tables/22222222-2222-4222-8222-222222222222?format=xlsx" };
const final = { id: "final", status: "completed", output: [], output_text: JSON.stringify({ answer: "**טווח הנתונים: 1 בינואר 2026 עד 9 בדצמבר 2026** בניתי טבלה", sources: [], freshness: null, confidence: "exact", filtersUsed: {}, suggestedNextAction: "להוריד", couldNotVerify: [] }) };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("OPENAI_API_KEY", "test-only-not-a-real-key");
  vi.stubEnv("OPENAI_MODEL", "test-model");
  mocks.message.mockResolvedValue("message-id");
  mocks.tool.mockResolvedValue({ name: "build_purchase_table", data: { rowCount: 1, range: { from: "2026-01-01", to: "2026-12-09", label: "1 בינואר 2026 עד 9 בדצמבר 2026", note: "" } }, rowCount: 1, sources: ["mart_procurement_invoice_lines"], citations: [], table });
  mocks.create
    .mockResolvedValueOnce({ id: "calls", status: "completed", output: [{ type: "function_call", name: "build_purchase_table", arguments: '{"preset":"lamination"}', call_id: "c1" }] })
    .mockResolvedValueOnce(final);
});

describe("AI table artifacts in admin/purchasing answers (B5)", () => {
  it("returns the table to the browser, keeps its rows away from the model, and passes the server identity", async () => {
    const answer = await runBinaAiChat({ identity: OWNER, role: "purchasing", message: "כל הרכש של למינציה מינואר" });
    expect(mocks.tool).toHaveBeenCalledWith("build_purchase_table", { preset: "lamination" }, expect.objectContaining({ identity: OWNER }));
    expect(answer.tables).toEqual([table]);
    const modelInput = JSON.stringify(mocks.create.mock.calls[1][0].input);
    expect(modelInput).not.toContain("SECRET-ROW-VALUE");
    expect(modelInput).not.toContain("downloadUrl");
    expect(mocks.message).toHaveBeenLastCalledWith(expect.objectContaining({ role: "assistant", metadata: expect.objectContaining({ tables: [table] }) }));
  });
  it("offers the preset columns before building when the request is vague", async () => {
    await runBinaAiChat({ identity: OWNER, role: "purchasing", message: "תוציא לי אקסל" });
    expect(mocks.create.mock.calls[0][0].instructions).toMatch(/FIRST offer the preset columns/);
    expect(mocks.create.mock.calls[0][0].tools.map((tool: { name: string }) => tool.name)).toContain("build_purchase_table");
  });
  it("answers with an empty tables list when nothing was built", async () => {
    mocks.create.mockReset().mockResolvedValue(final);
    expect((await runBinaAiChat({ identity: OWNER, role: "admin", message: "שלום" })).tables).toEqual([]);
  });
});
