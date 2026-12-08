// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { WhatsAppLinkSection } from "@/app/account/_components/whatsapp-link-section";

const fetchMock = vi.fn();
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("React", React);
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("WhatsApp section in /account", () => {
  it("links a number with a code, then shows it connected", async () => {
    fetchMock
      .mockReturnValueOnce(reply({ enabled: true, link: { state: "none" } }))
      .mockReturnValueOnce(reply({ link: { state: "pending", phoneSuffix: "4567", expiresAt: "2099-01-01T00:00:00Z" }, codeSent: true, reason: null }))
      .mockReturnValueOnce(reply({ link: { state: "linked", phoneSuffix: "4567", verifiedAt: "2026-12-10T08:00:00Z" } }));
    render(<WhatsAppLinkSection />);
    fireEvent.change(await screen.findByLabelText("מספר נייד"), { target: { value: "050-123-4567" } });
    fireEvent.click(screen.getByRole("button", { name: "שליחת קוד אימות" }));
    expect(await screen.findByText("שלחנו קוד אימות בוואטסאפ.")).toBeTruthy();
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ action: "start", phone: "050-123-4567" });
    fireEvent.change(screen.getByLabelText("קוד אימות"), { target: { value: "12a3456" } });
    fireEvent.click(screen.getByRole("button", { name: "אימות" }));
    expect(await screen.findByText("המספר חובר בהצלחה.")).toBeTruthy();
    expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toEqual({ action: "verify", code: "123456" });
    expect(screen.getByRole("button", { name: "ניתוק המספר" })).toBeTruthy();
  });

  it("says when the service is off and the code was not sent, and shows conflicts in Hebrew", async () => {
    fetchMock
      .mockReturnValueOnce(reply({ enabled: false, link: { state: "none" } }))
      .mockReturnValueOnce(reply({ error: "PHONE_IN_USE" }, 409));
    render(<WhatsAppLinkSection />);
    expect(await screen.findByText("השירות עדיין לא הופעל בחברה.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("מספר נייד"), { target: { value: "0501234567" } });
    fireEvent.click(screen.getByRole("button", { name: "שליחת קוד אימות" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("המספר הזה כבר מחובר לחשבון אחר."));
  });
});
