// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ id: "11111111-1111-4111-8111-111111111111", push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: mocks.id }),
  useRouter: () => ({ push: mocks.push, replace: vi.fn() }),
  usePathname: () => "/admin/hr/complaints",
}));
vi.mock("@/app/admin/_components/admin-layout", () => ({
  AdminLayout: ({ header, children }: { header: React.ReactNode; children: React.ReactNode }) => (
    <div>
      {header}
      {children}
    </div>
  ),
}));
vi.mock("@/contexts/PortalContext", () => ({
  usePortal: () => ({ user: { id: "hr-1", portal_role: "admin", full_name: "הילה" }, loading: false, error: false }),
}));

import DetailPage from "@/app/admin/hr/complaints/[id]/page";
import ComplaintsPage from "@/app/complaints/page";

const anonymousDetail = {
  complaint: {
    id: mocks.id, public_ref: "ABCD-2345", category: "conduct", description: "יחס פוגעני מצד ממונה",
    is_anonymous: true, worker_id: null, worker_name: null, contact_name: null, contact_phone: null,
    worker_code_entered: null, has_attachment: false, status: "new", received_by: null, assigned_to: null,
    received_at: null, resolved_at: null, resolution_note: null,
    created_at: "2026-12-09T07:00:00Z", updated_at: "2026-12-09T07:00:00Z",
  },
  events: [{ id: "e1", event_type: "created", actor_id: null, from_status: null, to_status: "new", note: null, details: {}, at: "2026-12-09T07:00:00Z" }],
  users: { "hr-1": "הילה" },
  handlers: [{ id: "hr-1", full_name: "הילה" }],
};

describe("HR complaint detail", () => {
  beforeEach(() => vi.stubGlobal("React", React));
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("shows an anonymous case with no identity fields and records 'קבלתי' with the actor", async () => {
    const received = {
      ...anonymousDetail,
      complaint: { ...anonymousDetail.complaint, status: "received", received_by: "hr-1", received_at: "2026-12-09T08:00:00Z" },
      events: [
        ...anonymousDetail.events,
        { id: "e2", event_type: "received", actor_id: "hr-1", from_status: "new", to_status: "received", note: null, details: {}, at: "2026-12-09T08:00:00Z" },
      ],
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => anonymousDetail })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => received });
    vi.stubGlobal("fetch", fetchMock);

    render(<DetailPage />);
    expect(await screen.findByText(/פנייה אנונימית/)).toBeTruthy();
    expect(screen.queryByText("שם")).toBeNull();
    expect(screen.queryByText("טלפון")).toBeNull();
    expect(screen.queryByText("מספר עובד שהוזן")).toBeNull();

    // One next-step primary in the side panel (§5.20).
    fireEvent.click(screen.getByRole("button", { name: "קבלתי את הפנייה" }));
    await waitFor(() => expect(screen.getByText(/קיבל\/ה את הפנייה/)).toBeTruthy());
    const [, init] = fetchMock.mock.calls[1];
    expect(JSON.parse(init.body)).toEqual({ action: "receive" });
    expect(screen.queryByRole("button", { name: "קבלתי את הפנייה" })).toBeNull();
    expect(screen.getByRole("button", { name: "התחלת טיפול" })).toBeTruthy();
  });

  it("only offers allowed next statuses", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => anonymousDetail }));
    render(<DetailPage />);
    // A new case: the primary receives it; ⋯ offers closing only (no reopen, no resolve before receipt).
    expect(await screen.findByRole("button", { name: "קבלתי את הפנייה" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "פעולות נוספות" }));
    const items = (await screen.findAllByRole("menuitem")).map((item) => item.textContent);
    expect(items).toEqual(["סגירת הפנייה…"]);
  });
});

describe("public complaint form", () => {
  beforeEach(() => vi.stubGlobal("React", React));
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("does not send name or phone typed before switching back to anonymous", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 201, json: async () => ({ publicRef: "WXYZ-6789" }) });
    vi.stubGlobal("fetch", fetchMock);
    render(<ComplaintsPage />);
    fireEvent.click(screen.getByRole("radio", { name: /בשמי/ }));
    fireEvent.change(screen.getByLabelText("שם מלא"), { target: { value: "דני" } });
    fireEvent.change(screen.getByLabelText("טלפון"), { target: { value: "0501234567" } });
    fireEvent.click(screen.getByRole("radio", { name: /אנונימי/ }));
    fireEvent.change(screen.getByLabelText("נושא"), { target: { value: "safety" } });
    fireEvent.change(screen.getByLabelText("מה קרה?"), { target: { value: "מגן חסר במכונה" } });
    fireEvent.click(screen.getByRole("button", { name: "שליחה אנונימית" }));
    expect(await screen.findByText("WXYZ-6789")).toBeTruthy();
    const body = fetchMock.mock.calls[0][1].body as FormData;
    expect(body.get("mode")).toBe("anonymous");
    expect(body.get("name")).toBeNull();
    expect(body.get("phone")).toBeNull();
    expect(body.get("workerCode")).toBeNull();
  });
});

describe("QR poster", () => {
  beforeEach(() => vi.stubGlobal("React", React));
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("renders the QR for the form URL with Hebrew instructions", async () => {
    const { ComplaintsPoster } = await import("@/app/admin/hr/complaints/_components/complaints-poster");
    render(<ComplaintsPoster url="https://staging.example.test/complaints" />);
    const svg = screen.getByRole("img", { name: "קוד QR לטופס תלונת עובד" });
    expect(svg.getAttribute("viewBox")).toBe("0 0 41 41"); // version 4 + quiet zone
    expect(svg.querySelector("path")?.getAttribute("d")?.length).toBeGreaterThan(1000);
    expect(screen.getAllByText("https://staging.example.test/complaints").length).toBe(2);
    expect(screen.getByText("יש לך תלונה?")).toBeTruthy();
  });
});
