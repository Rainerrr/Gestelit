import { afterEach, describe, expect, it, vi } from "vitest";
import { AssignForbidden, assignMany, listAssignable, toAssignableRow } from "@/components/sales/customers/assign-api";
import { assignSummary } from "@/components/sales/customers/unassigned-clients";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("customer assignment (admin spec §5.22)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("maps directory rows; an unassigned row has no owner name even when BINA names a rep", () => {
    const row = toAssignableRow({ client_ref: "bina:91018", customer_code: 91018, customer_name: "דפוס כהן", salesperson: "אבי", account_manager: "אבי", account_manager_sales_user_id: null });
    expect(row).toMatchObject({ client_ref: "bina:91018", code: 91018, name: "דפוס כהן", source_rep: "אבי", owner_id: null, owner_name: null, invoiced_12m: null });
  });

  it("reads the ILS total of a client-index style invoiced_12m when the route returns it", () => {
    expect(toAssignableRow({ client_ref: "x", invoiced_12m: [{ currency: "USD", total_amount: 5 }, { currency: "ILS", total_amount: "213192" }] }).invoiced_12m).toBe(213192);
    expect(toAssignableRow({ client_ref: "x", invoiced_12m: [] }).invoiced_12m).toBe(0);
  });

  it("turns 403 into AssignForbidden (the view hides) and reports which columns the route fills", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: "FORBIDDEN" }, 403)));
    await expect(listAssignable({})).rejects.toBeInstanceOf(AssignForbidden);

    vi.stubGlobal("fetch", vi.fn(async () => json({ rows: [{ client_ref: "local:1", customer_name: "לקוח" }], count: 31, users: [{ id: "u1", full_name: "דנה" }, { id: "", full_name: "x" }], unassignedCount: 31 })));
    const page = await listAssignable({ search: " כהן " });
    expect(page.total).toBe(31);
    expect(page.users).toEqual([{ id: "u1", full_name: "דנה" }]);
    expect(page.capabilities).toEqual({ invoiced: false, lastActivity: false });
    const url = String((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0]);
    expect(url).toContain("owner=unassigned");
    expect(url).toContain("search=%D7%9B%D7%94%D7%9F");
  });

  it("assigns each customer with the owner the viewer saw and counts conflicts apart", async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      bodies.push(body);
      return body.clientRef === "b" ? json({ error: "SALES_ASSIGNMENT_CONFLICT" }, 409) : json({ id: 1 });
    }));
    const results = await assignMany([{ clientRef: "a", expectedOwner: null }, { clientRef: "b", expectedOwner: "o1" }], "u1");
    expect(results).toEqual({ ok: 1, conflict: 1, failed: 0 });
    expect(bodies).toContainEqual({ clientRef: "b", salesUserId: "u1", expectedOwner: "o1" });
    expect(assignSummary(results, { id: "u1", full_name: "דנה" })).toEqual({ text: "לקוח אחד שויך לדנה · לקוח אחד השתנה בינתיים, לא נשמר", tone: "warning" });
  });
});
