import { describe, expect, it, vi } from "vitest";
import { classifySupabaseRequest, invalidatesAppData, withWriteInvalidation } from "@/lib/server/write-invalidation";
import { cachedAppRead } from "@/lib/server/app-cache";

const REST = "http://127.0.0.1:55434/rest/v1";

describe("write invalidation", () => {
  it("classifies table reads, table writes, read RPCs and write RPCs", () => {
    expect(classifySupabaseRequest(`${REST}/sales_activity_logs?select=*`, "GET")).toEqual({ target: "sales_activity_logs", writes: false });
    expect(classifySupabaseRequest(`${REST}/sales_activity_logs`, "POST")).toEqual({ target: "sales_activity_logs", writes: true });
    expect(classifySupabaseRequest(`${REST}/sales_quotes_manual?id=eq.1`, "PATCH").writes).toBe(true);
    expect(classifySupabaseRequest(`${REST}/rpc/get_sales_dashboard_summary`, "POST").writes).toBe(false);
    expect(classifySupabaseRequest(`${REST}/rpc/search_sales_client_activity`, "POST").writes).toBe(false);
    expect(classifySupabaseRequest(`${REST}/rpc/create_sales_activity_resolving`, "POST").writes).toBe(true);
    expect(classifySupabaseRequest(`${REST}/rpc/assign_sales_customer`, "POST").writes).toBe(true);
  });

  it("floor, sync and log writes do not empty the app caches", () => {
    expect(invalidatesAppData(`${REST}/sessions?id=eq.1`, "PATCH")).toBe(false);
    expect(invalidatesAppData(`${REST}/rpc/create_status_event_atomic`, "POST")).toBe(false);
    expect(invalidatesAppData(`${REST}/rpc/sync_bina_changed_rows`, "POST")).toBe(false);
    expect(invalidatesAppData(`${REST}/ai_chat_sessions`, "POST")).toBe(false);
    expect(invalidatesAppData(`${REST}/sales_notifications`, "POST")).toBe(true);
    expect(invalidatesAppData(`${REST}/sales_account_assignments`, "POST")).toBe(true);
  });

  it("a write through the wrapped fetch drops cached app reads; a read does not", async () => {
    const base = vi.fn(async () => new Response("[]", { status: 200 }));
    const wrapped = withWriteInvalidation(base as unknown as typeof fetch);
    expect(await cachedAppRead("feed", { u: "a" }, async () => "v1")).toBe("v1");
    await wrapped(`${REST}/sales_activity_logs?select=*`, { method: "GET" });
    expect(await cachedAppRead("feed", { u: "a" }, async () => "v2")).toBe("v1");
    await wrapped(`${REST}/sales_activity_logs`, { method: "POST", body: "{}" });
    expect(await cachedAppRead("feed", { u: "a" }, async () => "v3")).toBe("v3");
  });

  it("a failed write still drops (the outcome is unknown to the app, so no cached read is trusted)", async () => {
    const wrapped = withWriteInvalidation((async () => { throw new Error("network"); }) as unknown as typeof fetch);
    expect(await cachedAppRead("feed", { u: "b" }, async () => "old")).toBe("old");
    await expect(wrapped(`${REST}/sales_quotes_manual`, { method: "POST" })).rejects.toThrow("network");
    expect(await cachedAppRead("feed", { u: "b" }, async () => "new")).toBe("new");
  });
});
