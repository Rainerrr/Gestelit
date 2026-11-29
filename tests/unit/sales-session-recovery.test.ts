import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchSalesPortalSessionApi, fetchSalesPortalClientsApi, loginSalesPortalApi } from "@/lib/api/sales-portal";

describe("sales session recovery", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("recognizes the legacy expired-session response instead of showing a data error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ user: null }, { status: 401 })));
    await expect(fetchSalesPortalSessionApi()).rejects.toThrow("SALES_UNAUTHORIZED");
  });

  it("handles an expired session during autocomplete, including a non-JSON response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("Unauthorized", { status: 401 })));
    await expect(fetchSalesPortalClientsApi({ search: "דן" })).rejects.toThrow("SALES_UNAUTHORIZED");
  });

  it("does not mistake an outage for an expired session or an empty search", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("Bad Gateway", { status: 502 })));
    await expect(fetchSalesPortalClientsApi({ search: "דן" })).rejects.toThrow("REQUEST_FAILED");
  });

  it("preserves a specific login error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: "INVALID_EMAIL_OR_PASSWORD" }, { status: 401 })));
    await expect(loginSalesPortalApi({ email: "test@example.com", password: "incorrect" })).rejects.toThrow("INVALID_EMAIL_OR_PASSWORD");
  });

  it("keeps a successful empty scoped search distinct from a failure", async () => {
    const empty = { ownClients: [], suggestedClients: [] };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(empty)));
    await expect(fetchSalesPortalClientsApi({ search: "דן" })).resolves.toEqual(empty);
  });
});
