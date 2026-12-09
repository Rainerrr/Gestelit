import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = [string, ...unknown[]];
const state = vi.hoisted(() => ({
  queries: [] as Call[][],
  directory: [] as Array<Record<string, unknown>>,
  rpcRows: [] as Array<Record<string, unknown>>,
  inserted: null as Record<string, unknown> | null,
}));
vi.mock("@/lib/supabase/client", () => ({ createServiceSupabase: () => ({
  rpc: async () => ({ data: state.rpcRows, error: null }),
  from: (table: string) => {
    const calls: Call[] = [["from", table]];
    state.queries.push(calls);
    const rows = () => {
      if (table !== "sales_customer_directory") return [];
      const ilike = calls.find((c) => c[0] === "ilike");
      const eq = calls.find((c) => c[0] === "eq");
      const inRefs = calls.find((c) => c[0] === "in");
      if (ilike) return state.directory.filter((row) => String(row.customer_name).toLowerCase() === String(ilike[2]).toLowerCase());
      if (eq) return state.directory.filter((row) => row.key === eq[2]);
      if (inRefs) return state.directory.filter((row) => (inRefs[2] as string[]).includes(String(row.client_ref)));
      return [];
    };
    const query: Record<string, unknown> = {
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(resolve({ data: rows(), error: null })),
      insert: (value: Record<string, unknown>) => { state.inserted = value; return query; },
      single: async () => ({ data: { id: "new", ...state.inserted }, error: null }),
    };
    for (const method of ["select", "eq", "ilike", "in", "limit"]) query[method] = (...args: unknown[]) => { calls.push([method, ...args]); return query; };
    return query;
  },
}) }));

import { BinaClientValidationError, createPendingBinaClient, duplicateClientKey } from "@/lib/data/bina-client-onboarding";

const rep = { id: "rep-id", full_name: "רגב הילת" };
const ariel = {
  client_ref: "bina:1", customer_code: 1, local_client_id: null, customer_name: "אריאל שלמוביץ'", customer_group: "פרטי",
  account_manager: "מתי ברגר", account_manager_sales_user_id: "rep-b", source: "bina_index", sync_status: "synced",
};

async function codeOf(promise: Promise<unknown>) {
  try { await promise; return null; } catch (error) { return error as BinaClientValidationError; }
}

describe("duplicate customers (A2)", () => {
  beforeEach(() => {
    state.queries = []; state.inserted = null; state.rpcRows = [];
    state.directory = [{ ...ariel, key: duplicateClientKey(ariel.customer_name) }];
  });

  it("the same Hebrew-tolerant key is a duplicate even with allow_similar_name, and names the owner", async () => {
    expect(duplicateClientKey("אריאל שלמוביץ׳")).toBe(duplicateClientKey("אריאל שלמוביץ'"));
    expect(duplicateClientKey("אריאל שלמוביץ בע\"מ")).toBe(duplicateClientKey("אריאל שלמוביץ"));
    const error = await codeOf(createPendingBinaClient(rep, { customer_name: "אריאל שלמוביץ׳", customer_group: "פרטי", allow_similar_name: true }));
    expect(error?.code).toBe("CLIENT_ALREADY_EXISTS");
    expect(error?.existingClient).toMatchObject({ client_ref: "bina:1", account_manager: "מתי ברגר", is_own: false });
    expect(state.inserted).toBeNull();
  });

  it("a similar (not identical) name lists the matches with owners; allow_similar_name then creates it", async () => {
    state.rpcRows = [{ customer_name: "אריאל שלמוביץ' הפקות", customer_code: 2, local_client_id: null }];
    state.directory.push({ ...ariel, client_ref: "bina:2", customer_code: 2, customer_name: "אריאל שלמוביץ' הפקות", key: "other" });
    const error = await codeOf(createPendingBinaClient(rep, { customer_name: "אריאל שלמוביץ הפקה", customer_group: "פרטי" }));
    expect(error?.code).toBe("CLIENT_SIMILAR_EXISTS");
    expect(error?.similarClients?.map((match) => [match.client_ref, match.account_manager])).toEqual([["bina:2", "מתי ברגר"]]);
    const created = await createPendingBinaClient(rep, { customer_name: "אריאל שלמוביץ הפקה", customer_group: "פרטי", allow_similar_name: true });
    expect(created).toMatchObject({ id: "new", customer_name: "אריאל שלמוביץ הפקה" });
  });
});
