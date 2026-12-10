import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ user: vi.fn(), rpc: vi.fn(), from: vi.fn() }));
vi.mock("@/lib/auth/portal-session", () => ({
  getPortalSessionUser: mocks.user,
  assertSameOrigin: (request: Request) => {
    if (request.headers.get("sec-fetch-site") === "cross-site") throw new Error("ORIGIN_FORBIDDEN");
  },
}));
vi.mock("@/lib/supabase/client", () => ({
  createServiceSupabase: () => ({
    rpc: (...args: unknown[]) => ({
      abortSignal: () => mocks.rpc(...args),
      then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => mocks.rpc(...args).then(resolve, reject),
    }),
    from: mocks.from,
  }),
}));
import { GET as getImports, POST as postImports } from "@/app/api/admin/imports/route";
import { GET as getPaper } from "@/app/api/admin/paper/route";
import { canUseAdminApi, canUseAiTool } from "@/lib/auth/portal-policy";

const user = (portal_role: "admin" | "purchasing" | "sales") => ({
  id: "00000000-0000-4000-8000-000000000001",
  email: "u@example.test",
  full_name: "U",
  phone: null,
  is_active: true,
  portal_role,
  session_version: 1,
});
const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/admin/imports", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
const fileBody = {
  kind: "file",
  file: { reference: "IMP-1", currency: "USD", fx_rate: 3.7, total_tons: 25 },
  lines: [
    { kind: "goods", amount: 17500, currency: "USD" },
    { kind: "deposit", amount: 5700 },
  ],
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.rpc.mockResolvedValue({ data: "11111111-1111-4111-8111-111111111111", error: null });
  mocks.from.mockReturnValue({
    select: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }),
  });
});

describe("import files API access", () => {
  it("lets a purchasing user save a file, audited under their id and role", async () => {
    mocks.user.mockResolvedValue(user("purchasing"));
    const response = await postImports(post(fileBody));
    expect(response.status).toBe(201);
    expect(mocks.rpc).toHaveBeenCalledWith(
      "save_import_file",
      expect.objectContaining({
        actor: "00000000-0000-4000-8000-000000000001",
        actor_role: "purchasing",
        expected_updated_at: null,
        lines: [
          expect.objectContaining({ kind: "goods", amount: 17500 }),
          expect.objectContaining({ kind: "deposit", is_refundable_deposit: true }),
        ],
      }),
    );
  });

  it("returns 403 to a sales user and never reaches the database", async () => {
    mocks.user.mockResolvedValue(user("sales"));
    expect((await postImports(post(fileBody))).status).toBe(403);
    expect((await getImports(new Request("http://localhost/api/admin/imports"))).status).toBe(403);
    expect((await getPaper(new Request("http://localhost/api/admin/paper"))).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("returns 401 without a session and 403 for a cross-site post", async () => {
    mocks.user.mockResolvedValue(null);
    expect((await postImports(post(fileBody))).status).toBe(401);
    mocks.user.mockResolvedValue(user("admin"));
    expect((await postImports(post(fileBody, { "sec-fetch-site": "cross-site" }))).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("rejects invalid input with 400 and a stale edit with 409", async () => {
    mocks.user.mockResolvedValue(user("purchasing"));
    expect((await postImports(post({ ...fileBody, lines: [{ kind: "goods", amount: -5 }] }))).status).toBe(400);
    expect((await postImports(post({ kind: "delete" }))).status).toBe(400);
    expect(
      (await postImports(post({ ...fileBody, file: { ...fileBody.file, id: "22222222-2222-4222-8222-222222222222" } }))).status,
    ).toBe(400); // an update must carry updated_at
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "STALE_RECORD" } });
    const stale = await postImports(
      post({ ...fileBody, file: { ...fileBody.file, id: "22222222-2222-4222-8222-222222222222" }, updated_at: "2026-12-09T10:00:00Z" }),
    );
    expect(stale.status).toBe(409);
  });

  it("lets purchasing add a dated default", async () => {
    mocks.user.mockResolvedValue(user("purchasing"));
    mocks.rpc.mockResolvedValue({ data: { id: "x", filesDatedAfter: 3 }, error: null });
    const response = await postImports(post({ kind: "default", valid_from: "2027-01-01", port_release_pct: 5, freight_amount_ils: 2600 }));
    expect(response.status).toBe(201);
    expect(mocks.rpc).toHaveBeenCalledWith("add_landed_cost_default", expect.objectContaining({ actor_role: "purchasing", new_port_release_pct: 5 }));
  });

  it("allowlists only the import write and the paper read for purchasing", () => {
    const req = (method: string, path: string) => new Request(`http://x.test${path}`, { method });
    expect(canUseAdminApi("purchasing", req("GET", "/api/admin/imports"))).toBe(true);
    expect(canUseAdminApi("purchasing", req("POST", "/api/admin/imports"))).toBe(true);
    expect(canUseAdminApi("purchasing", req("DELETE", "/api/admin/imports"))).toBe(false);
    expect(canUseAdminApi("purchasing", req("GET", "/api/admin/paper?export=xlsx"))).toBe(true);
    expect(canUseAdminApi("purchasing", req("POST", "/api/admin/paper"))).toBe(false);
    expect(canUseAdminApi("purchasing", req("POST", "/api/admin/operations"))).toBe(false);
    expect(canUseAdminApi("sales", req("GET", "/api/admin/imports"))).toBe(false);
    expect(canUseAiTool("purchasing", "get_landed_costs")).toBe(true);
    expect(canUseAiTool("purchasing", "get_paper_analysis")).toBe(true);
    expect(canUseAiTool("sales", "get_paper_analysis")).toBe(false);
  });
});
