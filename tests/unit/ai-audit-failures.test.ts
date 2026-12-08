import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ from: vi.fn(), insert: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({
  createServiceSupabase: () => ({ from: mocks.from }),
}));
import {
  logAiSecurityEvent,
  logAiToolCall,
  logAiUsage,
  reportAuditWriteFailure,
} from "@/lib/ai/audit";

let spy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.from.mockReturnValue({ insert: mocks.insert });
  spy = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => spy.mockRestore());

describe("AI audit write failures (O3)", () => {
  it("logs a failed ai_usage insert without the payload", async () => {
    mocks.insert.mockResolvedValue({
      data: null,
      error: { code: "42501", message: "permission denied for table ai_usage" },
    });
    await logAiUsage({ sessionId: "s1", model: "secret-model-name", inputTokens: 5 });
    expect(spy).toHaveBeenCalledTimes(1);
    const line = String(spy.mock.calls[0][0]);
    expect(line).toContain("ai_usage");
    expect(line).toContain("42501");
    expect(line).not.toContain("secret-model-name");
    expect(line).not.toContain("s1");
  });

  it("logs failed tool-call and security-event inserts", async () => {
    mocks.insert.mockResolvedValue({ error: { code: "23503", message: "fk" } });
    await logAiToolCall({ sessionId: "s", toolName: "t", params: { q: "שאלה" } });
    await logAiSecurityEvent({ eventType: "x", details: { prompt: "תוכן" } });
    expect(spy).toHaveBeenCalledTimes(2);
    expect(String(spy.mock.calls[0][0])).toContain("ai_tool_calls");
    expect(String(spy.mock.calls[1][0])).toContain("ai_security_events");
    expect(spy.mock.calls.flat().join(" ")).not.toContain("שאלה");
    expect(spy.mock.calls.flat().join(" ")).not.toContain("תוכן");
  });

  it("stays silent on success and never throws", async () => {
    mocks.insert.mockResolvedValue({ error: null });
    await expect(logAiUsage({ sessionId: "s", model: "m" })).resolves.toBeUndefined();
    mocks.insert.mockReturnValue(undefined);
    await expect(logAiUsage({ sessionId: "s", model: "m" })).resolves.toBeUndefined();
    expect(spy).not.toHaveBeenCalled();
  });

  it("bounds the logged message length", () => {
    expect(reportAuditWriteFailure("ai_usage", { message: "x".repeat(1000) })).toBe(true);
    expect(String(spy.mock.calls[0][0]).length).toBeLessThan(260);
    expect(reportAuditWriteFailure("ai_usage", null)).toBe(false);
  });
});
