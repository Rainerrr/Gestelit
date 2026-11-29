// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
const mocks = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), clients: vi.fn(), session: vi.fn(), activities: vi.fn(), theme: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => mocks, usePathname: () => "/sales" }));
vi.mock("next-themes", () => ({ useTheme: () => ({ setTheme: mocks.theme }) }));
vi.mock("@/components/sales/new-client-dialog", () => ({ NewClientDialog: () => null }));
vi.mock("@/components/sales/add-to-calendar-button", () => ({ AddToCalendarButton: () => null }));
vi.mock("@/components/theme/theme-toggle", () => ({ ThemeToggle: () => null }));
vi.mock("@/lib/api/sales-portal", () => ({
  fetchSalesPortalSessionApi: mocks.session,
  fetchSalesPortalActivitiesApi: mocks.activities,
  fetchSalesPortalClientsApi: mocks.clients,
}));
import { SalesPortal } from "@/app/sales/_components/sales-portal";

describe("sales portal recovery", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("React", React);
    mocks.session.mockResolvedValue({ user: { id: "rep-id", full_name: "QA", scopes: [] } });
    mocks.activities.mockResolvedValue({ rows: [], summary: { todayCount: 0, weekCount: 0, openFollowUps: 0, estimatedPipeline: 0, actualRevenue: 0, headlineCurrency: "ILS" } });
    mocks.clients.mockResolvedValue({ ownClients: [], suggestedClients: [] });
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("redirects when the session check fails first", async () => {
    mocks.session.mockRejectedValue(new Error("SALES_UNAUTHORIZED"));
    mocks.activities.mockReturnValue(new Promise(() => {}));
    render(<SalesPortal />);
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/sales/login"));
    expect(screen.queryByText("לא הצלחנו לטעון את הדיווחים. נסו לרענן.")).toBeNull();
  });

  it("shows a search error and successfully retries without changing the query", async () => {
    mocks.clients.mockRejectedValue(new Error("REQUEST_FAILED"));
    render(<SalesPortal />);
    fireEvent.change(await screen.findByPlaceholderText("חיפוש לקוח משויך לפי שם או קוד"), { target: { value: "דן" } });
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByText(/לא נמצאו לקוחות משויכים/)).toBeNull();
    mocks.clients.mockResolvedValue({ ownClients: [{ customer_code: 521626, customer_name: 'דן אנד ברדסטריט (ישראל) בע"מ', owner_name: "מתי ברגר" }], suggestedClients: [] });
    fireEvent.click(screen.getByRole("button", { name: "נסו לחפש שוב" }));
    const option = await screen.findByRole("button", { name: /דן אנד ברדסטריט/ });
    expect(mocks.clients).toHaveBeenLastCalledWith({ search: "דן", limit: 12 });
    fireEvent.click(option);
    expect((screen.getByPlaceholderText("חיפוש לקוח משויך לפי שם או קוד") as HTMLInputElement).value).toContain("דן אנד ברדסטריט");
  });

  it("redirects when a session expires while searching", async () => {
    mocks.clients.mockRejectedValue(new Error("SALES_UNAUTHORIZED"));
    render(<SalesPortal />);
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/sales/login"));
  });

  it("shows an honest no-match message for a successful scoped search", async () => {
    render(<SalesPortal />);
    fireEvent.change(await screen.findByPlaceholderText("חיפוש לקוח משויך לפי שם או קוד"), { target: { value: "לא קיים" } });
    expect(await screen.findByText(/לא נמצאו לקוחות משויכים/)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
