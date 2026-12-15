import { afterEach, describe, expect, it, vi } from "vitest";
import { cachedSwr, invalidatePrefix, markStale, refreshStale } from "@/lib/server/ttl-cache";
import { cachedBina, invalidateProcurementReads, markBinaStale } from "@/lib/server/bina-cache";

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => ((resolve = done), (reject = fail)));
  return { promise, resolve, reject };
};
const flush = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};
const opts = { freshMs: 1_000, maxStaleMs: 60_000, tags: ["t"] };

describe("stale-while-revalidate server cache", () => {
  afterEach(() => vi.useRealTimers());

  it("single flight: concurrent cold readers share one load", async () => {
    const gate = deferred<number>();
    const load = vi.fn(() => gate.promise);
    const reads = [cachedSwr("k", opts, load), cachedSwr("k", opts, load), cachedSwr("k", opts, load)];
    gate.resolve(5);
    expect(await Promise.all(reads)).toEqual([5, 5, 5]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("serves a stale value at once and refreshes it once in the background", async () => {
    vi.useFakeTimers();
    expect(await cachedSwr("k", opts, async () => "v1")).toBe("v1");
    vi.advanceTimersByTime(1_500);
    const gate = deferred<string>();
    const load = vi.fn(() => gate.promise);
    expect(await cachedSwr("k", opts, load)).toBe("v1");
    expect(await cachedSwr("k", opts, load)).toBe("v1");
    await flush();
    expect(load).toHaveBeenCalledTimes(1);
    gate.resolve("v2");
    await flush();
    expect(await cachedSwr("k", opts, async () => "never")).toBe("v2");
  });

  it("past maxStale the reader waits for a fresh value", async () => {
    vi.useFakeTimers();
    await cachedSwr("k", opts, async () => "old");
    vi.advanceTimersByTime(61_000);
    expect(await cachedSwr("k", opts, async () => "new")).toBe("new");
  });

  it("a failed background refresh keeps the old value; a failed cold load is not stored", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await cachedSwr("k", opts, async () => "good");
    vi.advanceTimersByTime(1_500);
    expect(await cachedSwr("k", opts, async () => Promise.reject(new Error("down")))).toBe("good");
    await flush();
    expect(await cachedSwr("k", opts, async () => "ignored-during-backoff")).toBe("good");
    await expect(cachedSwr("cold", opts, async () => Promise.reject(new Error("down")))).rejects.toThrow("down");
    expect(await cachedSwr("cold", opts, async () => "ok")).toBe("ok");
    warn.mockRestore();
  });

  it("markStale keeps serving; refreshStale reloads only recently read stale keys, one at a time", async () => {
    await cachedSwr("bina:a", opts, async () => "a1");
    await cachedSwr("bina:b", opts, async () => "b1");
    await cachedSwr("other", opts, async () => "o1");
    markStale("bina:");
    let running = 0;
    let peak = 0;
    const slow = (value: string) => async () => {
      running += 1;
      peak = Math.max(peak, running);
      await flush();
      running -= 1;
      return value;
    };
    // Read once more (registers the newer loader) without waiting: still the old value.
    expect(await cachedSwr("bina:a", opts, slow("a2"))).toBe("a1");
    expect(await cachedSwr("bina:b", opts, slow("b2"))).toBe("b1");
    await refreshStale("bina:");
    expect(peak).toBe(1);
    expect(await cachedSwr("bina:a", opts, async () => "x")).toBe("a2");
    expect(await cachedSwr("bina:b", opts, async () => "x")).toBe("b2");
    expect(await cachedSwr("other", opts, async () => "x")).toBe("o1");
  });

  it("a write (invalidatePrefix) drops: the writer's next read waits; a load running across it is not kept", async () => {
    expect(await cachedSwr("bina:p", opts, async () => "before")).toBe("before");
    invalidatePrefix("bina:p");
    const gate = deferred<string>();
    const running = cachedSwr("bina:p", opts, () => gate.promise);
    invalidatePrefix("bina:p");
    gate.resolve("read-before-write");
    expect(await running).toBe("read-before-write");
    expect(await cachedSwr("bina:p", opts, async () => "after")).toBe("after");
  });

  it("a load that overlaps a sync's markStale is kept but stays stale", async () => {
    vi.useFakeTimers();
    const gate = deferred<string>();
    const running = cachedSwr("bina:s", opts, () => gate.promise);
    markStale("bina:");
    gate.resolve("pre-sync");
    expect(await running).toBe("pre-sync");
    const load = vi.fn(async () => "post-sync");
    vi.advanceTimersByTime(31_000);
    expect(await cachedSwr("bina:s", opts, load)).toBe("pre-sync");
    await flush();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("cachedBina: sync marks stale (served), a procurement write drops", async () => {
    expect(await cachedBina("procurement", {}, async () => "p1")).toBe("p1");
    expect(await cachedBina("finance", {}, async () => "f1")).toBe("f1");
    markBinaStale();
    expect(await cachedBina("finance", {}, async () => "f2")).toBe("f1");
    invalidateProcurementReads();
    expect(await cachedBina("procurement", {}, async () => "p2")).toBe("p2");
  });
});

describe("BINA sync settle", () => {
  afterEach(() => vi.useRealTimers());

  it("reloads the stale values once the burst is quiet, not per batch", async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const rpc = vi.fn(async () => ({ data: { rows: 0 }, error: null }));
    vi.doMock("@/lib/supabase/client", () => ({ createServiceSupabase: () => ({ rpc }) }));
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const cache = await import("@/lib/server/bina-cache");
    const { noteBinaSyncChange } = await import("@/lib/server/warmup");
    await cache.cachedBina("weekly", { start: "2026-12-06" }, async () => "w1");
    const reload = vi.fn(async () => "w2");
    noteBinaSyncChange(1_000);
    await vi.advanceTimersByTimeAsync(500);
    noteBinaSyncChange(1_000);
    expect(await cache.cachedBina("weekly", { start: "2026-12-06" }, reload)).toBe("w1");
    expect(reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_100);
    await flush();
    expect(rpc).toHaveBeenCalledWith("refresh_bina_data_quality");
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(await cache.cachedBina("weekly", { start: "2026-12-06" }, async () => "x")).toBe("w2");
    info.mockRestore();
    vi.doUnmock("@/lib/supabase/client");
  });
});
