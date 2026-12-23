// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { askData } from "@/components/sales/ai/ask-api";
import { cancelAskQuestion, claimAskConversation, retryAskQuestion, sendAskQuestion, useAskState } from "@/components/sales/ai/ask-store";

vi.mock("@/components/sales/ai/ask-api", async importOriginal => ({
  ...await importOriginal<typeof import("@/components/sales/ai/ask-api")>(),
  askData: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("cancels a slow sales answer, ignores it when late, and retries against the original contact", async () => {
  const context = { scope: "personal" as const, isManager: false, client: "bina:55" };
  claimAskConversation("sales-test-a");
  const { result } = renderHook(useAskState);
  let finish!: (answer: { answer: string }) => void;
  vi.mocked(askData).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  let first!: Promise<void>;
  act(() => { first = sendAskQuestion("מה פתוח?", context); });
  expect(result.current.pending).toBe("מה פתוח?");
  act(() => cancelAskQuestion());
  expect(result.current.pending).toBeNull();
  expect(result.current.turns[0].failure).toBe("cancelled");
  expect(vi.mocked(askData).mock.calls[0][1]?.aborted).toBe(true);
  vi.mocked(askData).mockResolvedValueOnce({ answer: "תשובה חדשה" });
  await act(() => retryAskQuestion(result.current.turns[0].id, { ...context, client: "bina:86" }));
  expect(vi.mocked(askData).mock.calls[1][0]).toMatchObject({ client: "bina:55", history: [] });
  await act(async () => { finish({ answer: "תשובה ישנה" }); await first; });
  expect(result.current.turns.map(turn => turn.content)).toEqual(["מה פתוח?", "תשובה חדשה"]);
});

it("turns an empty answer into a retryable question and clears it for the next user", async () => {
  claimAskConversation("sales-test-b");
  const { result } = renderHook(useAskState);
  vi.mocked(askData).mockResolvedValueOnce({ answer: "  " });
  await act(() => sendAskQuestion("שאלה", { scope: "personal", isManager: false }));
  expect(result.current.turns).toMatchObject([{ failure: "failed", content: "שאלה" }]);
  act(() => claimAskConversation("sales-test-c"));
  expect(result.current.turns).toEqual([]);
});
