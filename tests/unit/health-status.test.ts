import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ result: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({
  createServiceSupabase: () => ({
    from: () => ({
      select: () => ({
        limit: () => ({ abortSignal: () => mocks.result() }),
      }),
    }),
  }),
}));
import { GET as health } from "@/app/api/health/route";
import { GET as stream } from "@/app/api/status/stream/route";
import { deployedCommit } from "@/lib/status/health";
import {
  isHealthyApiResponse,
  realtimeWebsocketUrl,
  shortCommit,
} from "@/lib/status/checks";

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.RENDER_GIT_COMMIT;
  delete process.env.GIT_COMMIT_SHA;
});

describe("/api/health", () => {
  it("returns the commit and a Supabase ok", async () => {
    process.env.RENDER_GIT_COMMIT = "460F820abcdef0123456789abcdef0123456789a";
    mocks.result.mockResolvedValue({ data: [{ id: "x" }], error: null });
    const response = await health();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      commit: "460f820abcdef0123456789abcdef0123456789a",
      supabase: "ok",
    });
  });

  it("reports fail without leaking the error, and unknown without a commit", async () => {
    mocks.result.mockResolvedValue({ data: null, error: { message: "password=secret" } });
    const body = await (await health()).json();
    expect(body).toEqual({ commit: "unknown", supabase: "fail" });
    mocks.result.mockRejectedValue(new Error("network"));
    expect((await (await health()).json()).supabase).toBe("fail");
  });

  it("accepts only a hex commit from the env", () => {
    expect(deployedCommit({ GIT_COMMIT_SHA: "abc1234" })).toBe("abc1234");
    expect(deployedCommit({ RENDER_GIT_COMMIT: "", GIT_COMMIT_SHA: "abc1234" })).toBe("abc1234");
    expect(deployedCommit({ GIT_COMMIT_SHA: "not a sha; secret" })).toBe("unknown");
    expect(deployedCommit({})).toBe("unknown");
  });
});

describe("/api/status/stream", () => {
  it("streams ticks and then done as an event stream", async () => {
    const response = await stream(new Request("http://localhost/api/status/stream"));
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    expect(response.headers.get("x-accel-buffering")).toBe("no");
    const text = await response.text();
    expect(text.match(/event: tick/g)).toHaveLength(3);
    expect(text).toContain("event: done");
  });
});

describe("status page checks", () => {
  it("builds the realtime websocket URL", () => {
    expect(realtimeWebsocketUrl("https://abc.supabase.co", "anon")).toBe(
      "wss://abc.supabase.co/realtime/v1/websocket?apikey=anon&vsn=1.0.0",
    );
    expect(realtimeWebsocketUrl("http://127.0.0.1:54321", "k")).toContain("ws://127.0.0.1:54321/realtime/v1/websocket");
    expect(realtimeWebsocketUrl(undefined, "k")).toBeNull();
    expect(realtimeWebsocketUrl("not a url", "k")).toBeNull();
  });

  it("treats only a 200 JSON body with a commit as healthy", () => {
    expect(isHealthyApiResponse(200, { commit: "unknown", supabase: "fail" })).toBe(true);
    expect(isHealthyApiResponse(502, { commit: "a" })).toBe(false);
    expect(isHealthyApiResponse(200, null)).toBe(false);
    expect(shortCommit("460f820abc")).toBe("460f820");
    expect(shortCommit("unknown")).toBeNull();
  });
});
