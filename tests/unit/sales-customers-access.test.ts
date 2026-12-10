import { beforeEach, describe, expect, it, vi } from "vitest";
import { ForbiddenError, UnauthorizedError } from "@/lib/auth/permissions";

const mocks = vi.hoisted(() => ({ admin: vi.fn(), sales: vi.fn(), db: vi.fn() }));
vi.mock("@/app/api/admin/sales-daily-log/_route-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/api/admin/sales-daily-log/_route-utils")>()),
  requireSalesAdmin: mocks.admin,
}));
vi.mock("@/lib/auth/sales-session", () => ({ getSalesSessionUser: mocks.sales }));
vi.mock("@/lib/supabase/client", () => ({ createServiceSupabase: mocks.db }));

import { requireSalesCustomersAccess } from "@/app/api/admin/sales-customers/_access";
import { GET, POST } from "@/app/api/admin/sales-customers/route";

const manager = { id: "m", scopes: ["sales_personal_view", "sales_team_view", "sales_client_manage"] };
const rep = { id: "r", scopes: ["sales_personal_view", "sales_activity_write"] };
const req = (method = "GET", body?: unknown) =>
  new Request("https://example.test/api/admin/sales-customers?owner=unassigned", { method, body: body ? JSON.stringify(body) : undefined });

describe("customer assignment access (admin spec §5.22: admin + sales_team_view)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.admin.mockRejectedValue(new ForbiddenError("Module access denied"));
  });

  it("lets the portal admin in without reading sales roles", async () => {
    mocks.admin.mockResolvedValue({ user: { id: "a" } });
    await expect(requireSalesCustomersAccess(req())).resolves.toEqual({ user: { id: "a" } });
    expect(mocks.sales).not.toHaveBeenCalled();
  });

  it("lets a sales manager (sales_team_view) read and, with sales_client_manage, assign", async () => {
    mocks.sales.mockResolvedValue(manager);
    await expect(requireSalesCustomersAccess(req())).resolves.toEqual({ user: manager });
    await expect(requireSalesCustomersAccess(req("POST"), { write: true })).resolves.toEqual({ user: manager });
    mocks.sales.mockResolvedValue({ ...manager, scopes: ["sales_team_view"] });
    await expect(requireSalesCustomersAccess(req("POST"), { write: true })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("refuses a rep, purchasing (sales session forbidden) and a role-read outage", async () => {
    mocks.sales.mockResolvedValue(rep);
    await expect(requireSalesCustomersAccess(req())).rejects.toBeInstanceOf(ForbiddenError);
    mocks.sales.mockRejectedValue(new Error("SALES_FORBIDDEN"));
    await expect(requireSalesCustomersAccess(req())).rejects.toBeInstanceOf(ForbiddenError);
    mocks.sales.mockRejectedValue(new Error("SALES_AUTHORIZATION_UNAVAILABLE"));
    await expect(requireSalesCustomersAccess(req())).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("keeps a signed-out caller at 401 and the route answers 403 to a rep before any query", async () => {
    mocks.admin.mockRejectedValue(new UnauthorizedError("Sign in required"));
    await expect(requireSalesCustomersAccess(req())).rejects.toBeInstanceOf(UnauthorizedError);
    expect(mocks.sales).not.toHaveBeenCalled();

    mocks.admin.mockRejectedValue(new ForbiddenError("Module access denied"));
    mocks.sales.mockResolvedValue(rep);
    expect((await GET(req())).status).toBe(403);
    expect((await POST(req("POST", { clientRef: "bina:1", salesUserId: "00000000-0000-0000-0000-000000000001" }))).status).toBe(403);
    expect(mocks.db).not.toHaveBeenCalled();
  });
});
