// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const state = vi.hoisted(() => ({
  role: "sales", loading: false, canAskAi: false, ask: vi.fn(), close: vi.fn(),
}));
vi.mock("@/contexts/PortalContext", () => ({ usePortal: () => ({ user: { portal_role: state.role } }) }));
vi.mock("@/lib/sales/use-sales-session", () => ({ useSalesSession: () => state }));
vi.mock("@/components/ai/assistant-dock", () => ({ useAssistantDock: () => ({ ask: state.ask }) }));
vi.mock("@/lib/sales/overlay-links", () => ({
  useOverlay: () => ({ current: { kind: "ask", params: { q: "מה פתוח?" } }, close: state.close }),
}));
vi.mock("@/components/sales/report/new-client-sheet", () => ({ NewClientSheet: () => null }));
vi.mock("@/components/sales/ui/quick-report-sheet", () => ({ QuickReportSheet: () => null }));
vi.mock("@/components/sales/ui/use-breakpoint", () => ({ useIsDesktop: () => true }));
vi.mock("@/components/sales/ai/ask-sheet", () => ({
  AskSheet: ({ open }: { open: boolean }) => open ? <div role="dialog" /> : null,
}));
import { OverlayHost } from "@/components/sales/ui/overlay-host";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("direct sales ?ask=1 links", () => {
  it("waits for an authorized session before opening a question", () => {
    state.role = "sales";
    state.loading = true;
    state.canAskAi = true;
    const view = render(<OverlayHost pathname="/sales" />);
    expect(screen.queryByRole("dialog")).toBeNull();
    state.loading = false;
    state.canAskAi = false;
    view.rerender(<OverlayHost pathname="/sales" />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(state.ask).not.toHaveBeenCalled();
    state.canAskAi = true;
    view.rerender(<OverlayHost pathname="/sales" />);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("keeps the single admin dock handoff without opening a sales sheet", () => {
    state.role = "admin";
    state.canAskAi = true;
    state.loading = false;
    render(<OverlayHost pathname="/sales" />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(state.ask).toHaveBeenCalledOnce();
    expect(state.close).toHaveBeenCalledOnce();
  });
});
