import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  user: vi.fn(),
  start: vi.fn(),
  verify: vi.fn(),
  revoke: vi.fn(),
  status: vi.fn(),
  otp: vi.fn(),
}));
vi.mock("@/lib/auth/portal-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/portal-session")>()),
  getPortalSessionUser: m.user,
}));
vi.mock("@/lib/data/whatsapp", () => ({
  generateWhatsAppOtp: () => "123456",
  hashWhatsAppOtp: (userId: string, code: string) => `h:${userId}:${code}`,
  startWhatsAppLink: m.start,
  verifyWhatsAppLink: m.verify,
  revokeWhatsAppLink: m.revoke,
  getWhatsAppLinkStatus: m.status,
}));
vi.mock("@/lib/whatsapp/templates", () => ({ sendWhatsAppOtp: m.otp }));
import { DELETE, GET, POST } from "@/app/api/account/whatsapp/route";

const req = (method: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost:3000/api/account/whatsapp", {
    method,
    headers: { host: "localhost:3000", ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });

beforeEach(() => {
  vi.clearAllMocks();
  m.user.mockResolvedValue({ id: "rep-a", portal_role: "sales" });
  m.status.mockResolvedValue({ state: "none" });
  m.start.mockResolvedValue("started");
  m.otp.mockResolvedValue({ sent: false, reason: "disabled" });
  vi.spyOn(console, "info").mockImplementation(() => {});
});

describe("/account WhatsApp link", () => {
  it("requires a signed-in portal user", async () => {
    m.user.mockResolvedValue(null);
    expect((await GET(req("GET"))).status).toBe(401);
    expect((await POST(req("POST", { action: "start", phone: "0501234567" }))).status).toBe(401);
    expect((await DELETE(req("DELETE"))).status).toBe(401);
    expect(m.start).not.toHaveBeenCalled();
  });
  it("refuses cross-site requests", async () => {
    expect((await POST(req("POST", { action: "start", phone: "0501234567" }, { origin: "https://evil.test" }))).status).toBe(403);
    expect(m.start).not.toHaveBeenCalled();
  });
  it("reports disabled mode and the user's own status", async () => {
    const response = await GET(req("GET"));
    expect(await response.json()).toEqual({ enabled: false, link: { state: "none" } });
    expect(m.status).toHaveBeenCalledWith("rep-a");
  });
  it("starts a link for the signed-in user only, with a hashed code, and no-ops the send while disabled", async () => {
    const response = await POST(req("POST", { action: "start", phone: "050-123-4567", userId: "rep-b" }));
    expect(response.status).toBe(200);
    expect(m.start).toHaveBeenCalledWith("rep-a", "+972501234567", "h:rep-a:123456");
    expect(m.otp).toHaveBeenCalledWith("rep-a", "+972501234567", "123456");
    expect(await response.json()).toMatchObject({ codeSent: false, reason: "disabled" });
  });
  it("rejects a bad phone and maps conflicts", async () => {
    expect((await POST(req("POST", { action: "start", phone: "abc" }))).status).toBe(400);
    m.start.mockResolvedValue("phone_in_use");
    const conflict = await POST(req("POST", { action: "start", phone: "0501234567" }));
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toEqual({ error: "PHONE_IN_USE" });
    m.start.mockResolvedValue("too_many");
    expect((await POST(req("POST", { action: "start", phone: "0501234567" }))).status).toBe(429);
    expect(m.otp).not.toHaveBeenCalled();
  });
  it("verifies a 6-digit code against the user's own pending link", async () => {
    expect((await POST(req("POST", { action: "verify", code: "12" }))).status).toBe(400);
    m.verify.mockResolvedValue("wrong_code");
    expect((await POST(req("POST", { action: "verify", code: "000000" }))).status).toBe(400);
    m.verify.mockResolvedValue("verified");
    m.status.mockResolvedValue({ state: "linked", phoneSuffix: "4567", verifiedAt: "2026-12-10T08:00:00Z" });
    const ok = await POST(req("POST", { action: "verify", code: "123 456" }));
    expect(ok.status).toBe(200);
    expect(m.verify).toHaveBeenLastCalledWith("rep-a", "h:rep-a:123456");
  });
  it("revokes the user's own link", async () => {
    m.revoke.mockResolvedValue(true);
    expect((await DELETE(req("DELETE"))).status).toBe(200);
    expect(m.revoke).toHaveBeenCalledWith("rep-a", "rep-a");
  });
});
