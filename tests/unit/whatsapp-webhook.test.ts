import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signMetaBody } from "@/lib/whatsapp/signature";

const mocks = vi.hoisted(() => ({ process: vi.fn(), schedule: vi.fn() }));
vi.mock("@/lib/whatsapp/inbound", () => ({ processWhatsAppInbound: mocks.process }));
vi.mock("@/lib/whatsapp/runtime", () => ({
  createWhatsAppDeps: () => ({}),
  scheduleWhatsAppWork: mocks.schedule,
}));
import { GET, POST } from "@/app/api/whatsapp/webhook/route";

const ENV = {
  WHATSAPP_ENABLED: "1",
  WHATSAPP_TOKEN: "token",
  WHATSAPP_PHONE_NUMBER_ID: "123",
  WHATSAPP_APP_SECRET: "app-secret",
  WHATSAPP_VERIFY_TOKEN: "verify-me",
};
const payload = JSON.stringify({
  object: "whatsapp_business_account",
  entry: [{ changes: [{ value: { messages: [{ id: "wamid.1", from: "972501234567", type: "text", text: { body: "שלום" } }] } }] }],
});
const post = (body: string, signature?: string | null) =>
  POST(
    new Request("https://example.test/api/whatsapp/webhook", {
      method: "POST",
      body,
      headers: signature === null ? {} : { "x-hub-signature-256": signature ?? signMetaBody(body, ENV.WHATSAPP_APP_SECRET) },
    }),
  );
let pending: Promise<void> | undefined;
const get = (query: string) => GET(new Request(`https://example.test/api/whatsapp/webhook?${query}`));

beforeEach(() => {
  vi.clearAllMocks();
  for (const [key, value] of Object.entries(ENV)) vi.stubEnv(key, value);
  pending = undefined;
  mocks.schedule.mockImplementation((work: () => Promise<void>) => {
    pending = work();
  });
  mocks.process.mockResolvedValue("answered");
});
afterEach(() => vi.unstubAllEnvs());

describe("disabled mode", () => {
  it("returns 404 for GET and POST and processes nothing while WHATSAPP_ENABLED is unset", async () => {
    vi.stubEnv("WHATSAPP_ENABLED", "");
    const getResponse = await get("hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=42");
    expect(getResponse.status).toBe(404);
    const postResponse = await post(payload);
    expect(postResponse.status).toBe(404);
    expect(await postResponse.json()).toEqual({ error: "WHATSAPP_DISABLED" });
    expect(mocks.schedule).not.toHaveBeenCalled();
    expect(mocks.process).not.toHaveBeenCalled();
  });
  it("stays disabled when the flag is on but the app secret is missing", async () => {
    vi.stubEnv("WHATSAPP_APP_SECRET", "");
    expect((await post(payload)).status).toBe(404);
  });
});

describe("subscription check", () => {
  it("echoes the challenge for the right token only", async () => {
    const ok = await get("hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=42");
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe("42");
    expect((await get("hub.mode=subscribe&hub.verify_token=nope&hub.challenge=42")).status).toBe(403);
  });
});

describe("signed deliveries", () => {
  it("rejects unsigned or wrongly signed bodies before parsing", async () => {
    expect((await post(payload, null)).status).toBe(401);
    expect((await post(payload, signMetaBody(payload, "another-secret"))).status).toBe(401);
    expect((await post(payload, signMetaBody(payload + "x", ENV.WHATSAPP_APP_SECRET))).status).toBe(401);
    expect(mocks.process).not.toHaveBeenCalled();
  });
  it("acknowledges a signed delivery and hands each message to the handler", async () => {
    const response = await post(payload);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: 1 });
    await pending;
    expect(mocks.process).toHaveBeenCalledWith(
      { id: "wamid.1", from: "972501234567", type: "text", text: "שלום" },
      {},
    );
  });
  it("acknowledges status callbacks without work, and rejects signed junk", async () => {
    const statuses = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ value: { statuses: [{}] } }] }] });
    expect(await (await post(statuses)).json()).toEqual({ received: 0 });
    expect(mocks.schedule).not.toHaveBeenCalled();
    expect((await post("not json")).status).toBe(400);
  });
  it("keeps going when one message fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const two = JSON.stringify({
      object: "whatsapp_business_account",
      entry: [{ changes: [{ value: { messages: [
        { id: "a", from: "972501234567", type: "text", text: { body: "1" } },
        { id: "b", from: "972501234567", type: "text", text: { body: "2" } },
      ] } }] }],
    });
    mocks.process.mockRejectedValueOnce(new Error("boom"));
    expect((await post(two)).status).toBe(200);
    await pending;
    expect(mocks.process).toHaveBeenCalledTimes(2);
  });
});
