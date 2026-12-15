// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import {
  abortable,
  installWriteInvalidation,
  invalidateAfterWrite,
  load,
  peek,
  setCacheOwner,
  sharedGet,
  subscribe,
} from "@/lib/client-cache/store";
import { useCached } from "@/lib/client-cache/use-cached";

afterEach(() => {
  vi.restoreAllMocks();
  setCacheOwner(null);
});

describe("client data cache", () => {
  it("dedupes concurrent loads of one key", async () => {
    const loader = vi.fn(async () => ({ rows: [1] }));
    const [a, b] = await Promise.all([load("k", loader), load("k", loader)]);
    expect(a).toBe(b);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(peek("k").data).toEqual({ rows: [1] });
  });

  it("a write drops what no screen shows and marks shown data stale", async () => {
    await load("hidden", async () => 1);
    await load("shown", async () => 2);
    const unsubscribe = subscribe("shown", () => undefined);
    invalidateAfterWrite();
    expect(peek("hidden").updatedAt).toBe(0);
    expect(peek("shown")).toMatchObject({ data: 2, stale: true });
    unsubscribe();
    // Unmounted while stale: never offered to the next screen.
    expect(peek("shown").updatedAt).toBe(0);
  });

  it("a read that was running when a write landed is not kept", async () => {
    let resolve!: (value: string) => void;
    const running = load("r", () => new Promise<string>((done) => (resolve = done)));
    await Promise.resolve(); // the loader starts on the next microtask
    invalidateAfterWrite();
    resolve("before-write");
    expect(await running).toBe("before-write");
    expect(peek("r").updatedAt).toBe(0);
  });

  it("another user (or sign-out) clears everything", async () => {
    setCacheOwner("user-a");
    await load("k", async () => "a's data");
    setCacheOwner("user-b");
    expect(peek("k").updatedAt).toBe(0);
  });

  it("persists to sessionStorage only for the same owner", async () => {
    vi.useFakeTimers();
    setCacheOwner("user-a");
    await load("json:/api/x", async () => ({ ok: 1 }));
    await vi.advanceTimersByTimeAsync(1_100);
    vi.useRealTimers();
    expect(window.sessionStorage.getItem("gestelit:data-cache:v1")).toContain("user-a");
    setCacheOwner(null);
    expect(window.sessionStorage.getItem("gestelit:data-cache:v1")).toBeNull();
  });

  it("shares GETs by URL and honours each caller's abort", async () => {
    const fetcher = vi.fn(async () => "body");
    const controller = new AbortController();
    const aborted = abortable(sharedGet("/api/y", fetcher), controller.signal);
    controller.abort();
    await expect(aborted).rejects.toMatchObject({ name: "AbortError" });
    expect(await sharedGet("/api/y", fetcher)).toBe("body");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("the fetch hook invalidates after a successful write to /api, not after a GET", async () => {
    const original = window.fetch;
    window.fetch = vi.fn(async () => new Response("{}", { status: 200 })) as typeof fetch;
    installWriteInvalidation();
    await load("w", async () => 1);
    await window.fetch("/api/admin/x");
    expect(peek("w").data).toBe(1);
    await window.fetch("/api/admin/x", { method: "POST" });
    expect(peek("w").updatedAt).toBe(0);
    window.fetch = original;
  });
});

describe("useCached", () => {
  it("shows cached data at once and revalidates it in the background", async () => {
    await load("h", async () => "old");
    // Older than the fresh window.
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
    let finish!: (value: string) => void;
    const loader = vi.fn(() => new Promise<string>((done) => (finish = done)));
    const { result } = renderHook(() => useCached("h", loader));
    expect(result.current.data).toBe("old");
    expect(result.current.loading).toBe(false);
    await waitFor(() => expect(result.current.refreshing).toBe(true));
    await waitFor(() => expect(typeof finish).toBe("function"));
    await act(async () => finish("new"));
    await waitFor(() => expect(result.current.data).toBe("new"));
    expect(result.current.refreshing).toBe(false);
  });

  it("first load: loading, then data; a failure keeps the error and no data", async () => {
    const { result } = renderHook(() => useCached("first", async () => Promise.reject(new Error("x"))));
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.error).toBeInstanceOf(Error));
    expect(result.current.loading).toBe(false);
    expect(result.current.data).toBeUndefined();
  });

  it("keeps the previous key's data while a new key loads", async () => {
    await load("p1", async () => "one");
    let finish!: (value: string) => void;
    const { result, rerender } = renderHook(({ key }) => useCached(key, key === "p1" ? async () => "one" : () => new Promise<string>((done) => (finish = done)), { keepPrevious: true }), { initialProps: { key: "p1" } });
    expect(result.current.data).toBe("one");
    rerender({ key: "p2" });
    expect(result.current.data).toBe("one");
    expect(result.current.refreshing).toBe(true);
    await waitFor(() => expect(typeof finish).toBe("function"));
    await act(async () => finish("two"));
    await waitFor(() => expect(result.current.data).toBe("two"));
  });
});

describe("in-flight cache invalidation", () => {
  it("does not attach an earlier owner's response to the same key after sign-in", async () => {
    setCacheOwner("owner-a");
    let resolveEarlier!: (value: string) => void;
    const earlier = load("shared-key", () => new Promise<string>((resolve) => { resolveEarlier = resolve; }));
    await Promise.resolve();
    const cancelled = expect(earlier).rejects.toMatchObject({ name: "AbortError" });
    setCacheOwner("owner-b");
    await load("shared-key", async () => "owner-b");
    resolveEarlier("owner-a");
    await cancelled;
    expect(peek("shared-key").data).toBe("owner-b");
  });

  it("reruns a mounted read invalidated while it was still in flight", async () => {
    let finish!: (value: string) => void;
    const reload = vi.fn<() => Promise<string>>()
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
      .mockResolvedValue("after write");
    const { result } = renderHook(() => useCached("mounted", reload));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    act(() => invalidateAfterWrite());
    await act(async () => finish("before write"));
    await waitFor(() => expect(result.current.data).toBe("after write"));
    expect(reload).toHaveBeenCalledTimes(2);
  });
});


describe("portal read recovery", () => {
  it("releases a stalled cache read even if its loader ignores cancellation", async () => {
    vi.useFakeTimers();
    try {
      const stalled = load("stalled", () => new Promise(() => {}));
      const failed = expect(stalled).rejects.toMatchObject({ name: "ReadTimeoutError" });
      await vi.advanceTimersByTimeAsync(15_000);
      await failed;
      expect(peek("stalled").pending).toBe(false);
      await expect(load("stalled", async () => "retried")).resolves.toBe("retried");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps cached rows for a refresh but does not show them under a different filter", async () => {
    await load("filter:A", async () => ["A"]);
    const newRows = vi.fn(() => new Promise<string[]>(() => {}));
    const { result, rerender } = renderHook(({ key }) => useCached(key, newRows), { initialProps: { key: "filter:A" } });
    expect(result.current.data).toEqual(["A"]);
    rerender({ key: "filter:B" });
    expect(result.current.data).toBeUndefined();
    expect(result.current.loading).toBe(true);
  });

  it("drops denied data, and retries a transient failure when the connection returns", async () => {
    await load("denied", async () => ["previously visible"]);
    await expect(load("denied", async () => { throw Object.assign(new Error("denied"), { status: 403 }); }, { force: true })).rejects.toThrow("denied");
    expect(peek("denied").data).toBeUndefined();

    const read = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(["back"]);
    const { result } = renderHook(() => useCached("offline", read));
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => window.dispatchEvent(new Event("online")));
    await waitFor(() => expect(result.current.data).toEqual(["back"]));
  });
});
