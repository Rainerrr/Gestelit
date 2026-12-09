import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ scope: vi.fn(), chat: vi.fn() }));
vi.mock("@/lib/auth/sales-session", () => ({ requireSalesScope: mocks.scope }));
vi.mock("@/lib/data/sales-chat", () => ({ runSalesChat: mocks.chat }));

import { POST } from "@/app/api/sales/ai/chat/route";

const REP = { id: "rep-chat-route", full_name: "נציג א", is_admin: false, scopes: ["sales_personal_view", "sales_ai_query"] };
const ask = () => POST(new Request("http://x/api/sales/ai/chat", { method: "POST", body: JSON.stringify({ message: "אילו הצעות מחכות לתשובה?" }) }));

describe("POST /api/sales/ai/chat error mapping", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.scope.mockResolvedValue({ ...REP, id: `rep-${Math.random()}` });
  });

  it.each(["OPENAI_API_KEY_MISSING", "OPENAI_MODEL_MISSING"])("reports %s as 503 SALES_AI_UNAVAILABLE, not a 500", async (code) => {
    mocks.chat.mockRejectedValue(new Error(code));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await ask();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "SALES_AI_UNAVAILABLE" });
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("keeps an unexpected failure a generic 500 without leaking the message", async () => {
    mocks.chat.mockRejectedValue(new Error("boom: internal detail"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await ask();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "SALES_AI_FAILED" });
    error.mockRestore();
  });

  it("still maps a blocked write request to 400 and auth to 401", async () => {
    mocks.chat.mockRejectedValue(new Error("SALES_AI_REQUEST_BLOCKED"));
    expect((await ask()).status).toBe(400);
    mocks.scope.mockRejectedValue(new Error("SALES_UNAUTHORIZED"));
    expect((await ask()).status).toBe(401);
  });
});
