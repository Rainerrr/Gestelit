import { beforeEach, describe, expect, it, vi } from "vitest";
import { createInMemoryMemoryStore } from "@/lib/ai/memory/store";

const HILA = "11111111-1111-4111-8111-111111111111";
const YUVAL = "22222222-2222-4222-8222-222222222222";
const mocks = vi.hoisted(() => ({ create: vi.fn(), tool: vi.fn(), personal: vi.fn(), query: vi.fn(), store: null as unknown }));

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
vi.mock("@/lib/data/sales-log", () => ({ fetchSalesSummary: mocks.personal, fetchSalesUserDashboard: mocks.personal }));
vi.mock("@/lib/ai/query/sales-execute", () => ({ runSalesAnalyticsQuery: mocks.query, runSalesBusinessQuery: mocks.query }));
vi.mock("@/lib/ai/memory/service", async () => {
  const actual = await vi.importActual<typeof import("@/lib/ai/memory/service")>("@/lib/ai/memory/service");
  return { ...actual, getMemoryService: async () => actual.createMemoryService(mocks.store as ReturnType<typeof createInMemoryMemoryStore>) };
});

import { runBinaAiChat } from "@/lib/ai/chat-orchestrator";
import { runSalesChat } from "@/lib/data/sales-chat";
import { createMemoryService } from "@/lib/ai/memory/service";

const final = (extra = {}) => ({
  id: "final",
  status: "completed",
  output: [],
  output_text: JSON.stringify({ answer: "שמרתי בזיכרון", sources: [], freshness: null, confidence: "inferred", filtersUsed: {}, suggestedNextAction: "x", couldNotVerify: [], evidence: [], suggestedQuestions: ["א", "ב"], ...extra }),
});
const memoryCall = (args: Record<string, unknown>) => ({
  id: "tool-response",
  status: "completed",
  output: [{ type: "function_call", name: "memory_write", call_id: "m1", arguments: JSON.stringify(args) }],
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("OPENAI_API_KEY", "test-only-not-a-real-key");
  vi.stubEnv("OPENAI_MODEL", "test-model");
  mocks.store = createInMemoryMemoryStore();
  mocks.personal.mockResolvedValue({ todayCount: 0, weekCount: 0, openFollowUps: 0, overdueFollowUps: 0, topClients: [], analytics: { filteredCount: 1, funnel: {}, eventMix: [], currencies: [], reps: [], opportunities: [], dataQuality: {}, isTruncated: false } });
});

describe("memory in the admin/purchasing chat", () => {
  it("sends the user's memory and rules, and saves to the session user's memory even for purchasing", async () => {
    const store = mocks.store as ReturnType<typeof createInMemoryMemoryStore>;
    await createMemoryService(store).write({ userId: HILA, source: "ui" }, { title: "עליי", append: "מעדיפה מחיר לטון ולא באחוזים" });
    await createMemoryService(store).write({ userId: YUVAL, source: "ui" }, { title: "עליי", append: "העדפה של יובל" });
    mocks.create.mockResolvedValueOnce(memoryCall({ title: "ייבוא נייר", kind: "rule", append: "לכל ייבוא 4% ועוד 2,600 ש\"ח לכל 25 טון", user_id: undefined })).mockResolvedValueOnce(final());
    await runBinaAiChat({ message: "תזכור שלכל ייבוא אני מוסיפה 4% ועוד 2,600 ש\"ח לכל 25 טון", identity: HILA, role: "purchasing" });
    const first = mocks.create.mock.calls[0][0];
    expect(first.instructions).toContain("PERSONAL MEMORY");
    expect(first.tools.map((tool: { name: string }) => tool.name)).toEqual(["memory_search", "memory_read", "memory_write", "memory_forget", "render_chart"]);
    const question = first.input.at(-1).content as string;
    expect(question).toContain("מעדיפה מחיר לטון");
    expect(question).not.toContain("יובל");
    expect(mocks.tool).not.toHaveBeenCalled();
    const saved = [...store.rows.values()].find((row) => row.title === "ייבוא נייר");
    expect(saved?.user_id).toBe(HILA);
    expect(saved?.body).toMatch(/^- \d{2}\.\d{2}\.\d{4}: לכל ייבוא 4%/);
    expect(JSON.parse(mocks.create.mock.calls[1][0].input[0].output)).toMatchObject({ data: { saved: true } });
  });

  it("refuses a memory call that names another user", async () => {
    mocks.create.mockResolvedValueOnce(memoryCall({ title: "עליי", append: "x", user_id: YUVAL })).mockResolvedValueOnce(final());
    await runBinaAiChat({ message: "תזכור", identity: HILA, role: "admin" });
    expect(JSON.parse(mocks.create.mock.calls[1][0].input[0].output)).toEqual({ error: "MEMORY_SCOPE_FORBIDDEN" });
    expect((mocks.store as ReturnType<typeof createInMemoryMemoryStore>).rows.size).toBe(0);
  });
});

describe("memory in the sales chat", () => {
  it("offers the memory tools and binds them to the signed-in rep", async () => {
    mocks.create.mockResolvedValueOnce(memoryCall({ title: "דפוס כהן", kind: "customer", append: "מעדיפים הצעה במייל" })).mockResolvedValueOnce(final());
    await runSalesChat({ message: "תזכור שדפוס כהן מעדיפים הצעה במייל", salesUserId: HILA, salesperson: "הילה", canViewTeam: false });
    const first = mocks.create.mock.calls[0][0];
    expect(first.instructions).toContain("PERSONAL MEMORY");
    expect(first.tools.map((tool: { name: string }) => tool.name)).toContain("memory_write");
    const row = [...(mocks.store as ReturnType<typeof createInMemoryMemoryStore>).rows.values()][0];
    expect(row).toMatchObject({ user_id: HILA, title: "דפוס כהן", kind: "customer" });
    expect(mocks.query).not.toHaveBeenCalled();
  });
});
