// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useCustomerSearch } from "@/components/sales/ui/use-customer-search";
import { salesFetch, SALES_READ_TIMEOUT_MS } from "@/lib/sales/fetcher";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("shows Hebrew directory results before the optional contact lookup completes", async () => {
  const name = 'א.ל. מדף ספרים בע"מ';
  const fetcher = vi.fn((url: string) => {
    if (url.startsWith("/api/sales/clients?")) {
      return Promise.resolve(Response.json({
        clients: [{ client_ref: "bina:7001", customer_name: name, is_own: true }],
      }));
    }
    // The profile database request is still pending.
    return new Promise<Response>(() => {});
  });
  vi.stubGlobal("fetch", fetcher);
  const { result } = renderHook(() => useCustomerSearch("א.ל. מדף ספרים", { delay: 0, lastContact: true }));
  await waitFor(() => expect(result.current.customers?.mine[0]?.name).toBe(name));
  expect(result.current.searching).toBe(false);
  expect(fetcher.mock.calls.some(([url]) => url.startsWith("/api/sales/client-index?"))).toBe(true);
});

it("ends a stalled shared GET with a retryable timeout and allows a fresh retry", async () => {
  vi.useFakeTimers();
  const fetcher = vi.fn()
    .mockImplementationOnce((_url, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
    }))
    .mockResolvedValueOnce(Response.json({ rows: ["recovered"] }));
  vi.stubGlobal("fetch", fetcher);
  const timedOut = expect(salesFetch("/api/sales/slow-test")).rejects.toMatchObject({ code: "SALES_READ_TIMEOUT" });
  await act(async () => vi.advanceTimersByTimeAsync(SALES_READ_TIMEOUT_MS));
  await timedOut;
  await expect(salesFetch("/api/sales/slow-test")).resolves.toEqual({ rows: ["recovered"] });
});
