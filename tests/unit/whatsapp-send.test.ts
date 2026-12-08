import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const data = vi.hoisted(() => ({
  resolve: vi.fn(),
  pending: vi.fn(),
  record: vi.fn(),
  verifiedPhone: vi.fn(),
}));
vi.mock("@/lib/data/whatsapp", () => ({
  resolveWhatsAppSender: data.resolve,
  hasPendingWhatsAppLink: data.pending,
  recordWhatsAppOutbound: data.record,
  getVerifiedWhatsAppPhone: data.verifiedPhone,
}));
import { sendWhatsAppText } from "@/lib/whatsapp/send";
import { buildReminderText, sendStaffReminder, sendWhatsAppOtp } from "@/lib/whatsapp/templates";
import { WHATSAPP_REFUSAL_TEXT } from "@/lib/whatsapp/messages";

const ENV = {
  WHATSAPP_ENABLED: "1",
  WHATSAPP_TOKEN: "token",
  WHATSAPP_PHONE_NUMBER_ID: "123",
  WHATSAPP_APP_SECRET: "app-secret",
  WHATSAPP_VERIFY_TOKEN: "verify-me",
  WHATSAPP_GRAPH_URL: "https://graph.local.test/v21.0",
};
const staff = { linkId: "l", userId: "rep-a", fullName: "א", role: "sales", phoneE164: "+972501234567", aiSessionId: null };
const fetchMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  for (const [key, value] of Object.entries(ENV)) vi.stubEnv(key, value);
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
  data.resolve.mockResolvedValue(staff);
  data.pending.mockResolvedValue(false);
  data.record.mockResolvedValue(undefined);
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("disabled mode", () => {
  it("sends nothing, logs a notice and records the message as not sent", async () => {
    vi.stubEnv("WHATSAPP_ENABLED", "");
    const result = await sendWhatsAppText({ to: "+972501234567", body: "שלום", purpose: "reply", userId: "rep-a" });
    expect(result).toEqual({ sent: false, reason: "disabled" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(console.info).toHaveBeenCalledWith("WHATSAPP_DISABLED: message not sent", { to: "…4567", purpose: "reply" });
    expect(data.record).toHaveBeenCalledWith(expect.objectContaining({ status: "not_sent_disabled" }));
  });
  it("an OTP request no-ops too, and the code is never stored", async () => {
    vi.stubEnv("WHATSAPP_ENABLED", "");
    data.pending.mockResolvedValue(true);
    expect(await sendWhatsAppOtp("rep-a", "+972501234567", "123456")).toEqual({ sent: false, reason: "disabled" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(data.record).toHaveBeenCalledWith(expect.objectContaining({ purpose: "otp" }));
  });
});

describe("outbound only to verified staff", () => {
  it("sends a reply to a verified staff link, digits only, as plain text", async () => {
    const result = await sendWhatsAppText({ to: "+972501234567", body: "תשובה", purpose: "reply", userId: "rep-a" });
    expect(result).toEqual({ sent: true, parts: 1 });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://graph.local.test/v21.0/123/messages");
    expect(JSON.parse(init.body)).toMatchObject({ messaging_product: "whatsapp", to: "972501234567", type: "text", text: { body: "תשובה" } });
    expect(init.headers.Authorization).toBe("Bearer token");
  });
  it("refuses any number that is not a verified staff link (a customer, an unknown, a revoked link)", async () => {
    data.resolve.mockResolvedValue(null);
    for (const purpose of ["reply", "notice", "error", "unsupported"] as const)
      expect(await sendWhatsAppText({ to: "+972541111111", body: "נתונים", purpose })).toEqual({ sent: false, reason: "recipient_not_allowed" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(data.record).not.toHaveBeenCalled();
  });
  it("refuses a reply addressed to one user but sent to another user's number", async () => {
    expect(await sendWhatsAppText({ to: "+972501234567", body: "x", purpose: "reply", userId: "rep-b" })).toEqual({ sent: false, reason: "recipient_not_allowed" });
  });
  it("lets an unverified number receive only the fixed refusal text", async () => {
    data.resolve.mockResolvedValue(null);
    expect(await sendWhatsAppText({ to: "+15550001111", body: "נתונים של הבימה", purpose: "refusal" })).toEqual({ sent: false, reason: "recipient_not_allowed" });
    expect(await sendWhatsAppText({ to: "+15550001111", body: WHATSAPP_REFUSAL_TEXT, purpose: "refusal" })).toEqual({ sent: true, parts: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("sends a code only to the requesting user's own pending link", async () => {
    expect(await sendWhatsAppOtp("rep-a", "+972501234567", "123456")).toEqual({ sent: false, reason: "recipient_not_allowed" });
    data.pending.mockResolvedValue(true);
    expect(await sendWhatsAppOtp("rep-a", "+972501234567", "123456")).toEqual({ sent: true, parts: 1 });
    expect(data.pending).toHaveBeenCalledWith("rep-a", "+972501234567");
  });
  it("uses the authentication template when one is configured", async () => {
    vi.stubEnv("WHATSAPP_OTP_TEMPLATE", "gestelit_code");
    data.pending.mockResolvedValue(true);
    await sendWhatsAppOtp("rep-a", "+972501234567", "654321");
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).toMatchObject({ type: "template", template: { name: "gestelit_code", language: { code: "he" } } });
    expect(JSON.stringify(body)).toContain("654321");
    expect(data.record).toHaveBeenCalledWith(expect.objectContaining({ body: "קוד אימות" }));
  });
  it("records a failed delivery without throwing", async () => {
    fetchMock.mockResolvedValue(new Response("bad", { status: 500 }));
    expect(await sendWhatsAppText({ to: "+972501234567", body: "x", purpose: "reply" })).toEqual({ sent: false, reason: "failed" });
    expect(data.record).toHaveBeenCalledWith(expect.objectContaining({ status: "failed" }));
  });
});

describe("S3 / S4 reminders", () => {
  it("goes only to the user's own verified number and skips users without one", async () => {
    data.verifiedPhone.mockResolvedValue(null);
    expect(await sendStaffReminder({ userId: "rep-a", name: "א", kind: "followups", items: [{ label: "הבימה" }] })).toEqual({ sent: false, reason: "not_linked" });
    expect(fetchMock).not.toHaveBeenCalled();
    data.verifiedPhone.mockResolvedValue("+972501234567");
    expect(await sendStaffReminder({ userId: "rep-a", name: "א", kind: "quotes", items: [{ label: "הצעה 7", detail: "הבימה" }] })).toEqual({ sent: true, parts: 1 });
    expect(await sendStaffReminder({ userId: "rep-a", name: "א", kind: "quotes", items: [] })).toEqual({ sent: false, reason: "empty" });
  });
  it("summarises at most five items", () => {
    const text = buildReminderText("followups", "דנה", Array.from({ length: 7 }, (_, i) => ({ label: `לקוח ${i + 1}` })));
    expect(text).toContain("יש לך 7 פולואפים");
    expect(text).toContain("• לקוח 5");
    expect(text).not.toContain("לקוח 6");
    expect(text).toContain("ועוד 2");
  });
});
