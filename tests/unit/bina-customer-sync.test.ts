import { describe, it, expect, vi } from "vitest";
import {
  differences,
  directory,
  fromCard,
  makeReader,
  syncCustomers,
} from "@/lib/server/bina-customer-sync.mjs";

const card = (custId: number, custName = "חנות לדוגמה", custSalesMan = "") => ({
  custId,
  custName,
  custSalesMan,
  custGroup: "",
});
const row = (id: number) => fromCard(card(id));
const pause = async () => {};
const dbFor = (rows: ReturnType<typeof fromCard>[]) => ({
  load: async () => rows,
  save: vi.fn(),
  latestDocumentCode: async () => 0,
});

describe("BINA customer mirror", () => {
  it("allows only a read on the vendor endpoint and discards contact details", async () => {
    const request = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify([{ ...card(33), ContactList: ["private"], custCell: "private" }])),
    );
    const result = await makeReader("test", request)({ custId: 33, docType: 1, tokenId: "wrong" });
    const [url, init] = request.mock.calls[0];
    expect(url).toBe("https://webfiles.binaw.com/post/PostJsonDocV2.aspx");
    expect(init?.redirect).toBe("error");
    expect(JSON.parse(String(init?.body))).toEqual({ tokenId: "test", docType: 2626, custId: 33 });
    expect(JSON.stringify(result)).not.toContain("private");
    expect(result).toEqual([row(33)]);
  });

  it("rejects provider errors, wrong customers and broken Hebrew", async () => {
    for (const v of [{ resCode: 1 }, card(17), card(9, "????"), card(9, "�")]) {
      const read = makeReader("test", async () => new Response(JSON.stringify([v])));
      await expect(read({ custId: 9 })).rejects.toThrow();
    }
  });

  it("covers a truncated 3000-row window including blank owners and refreshes changes only", async () => {
    const first = Array.from({ length: 3000 }, (_, i) => row(i + 1));
    const owner = fromCard(card(3002, "ישן", "נציג"));
    const changed = fromCard(card(3002, "חדש", "נציג"));
    const db = dbFor([...first, row(3001), owner]);
    const source = vi.fn(async (q: Record<string, unknown> = {}) => {
      if (q.custGroup) return [];
      if (q.custSalesMan === " ") return [row(3001)];
      if (q.custSalesMan === "נציג") return [changed, row(3003)];
      if (q.custId) return [];
      return first;
    });
    const result = await syncCustomers({ full: true, db, source, pause });
    expect(result).toMatchObject({ changed: 2, seen: 3003, calls: 6 });
    expect(db.save.mock.calls[0][0].map((x: typeof owner) => x.customer_code)).toEqual([3002, 3003]);
    expect(differences([changed], new Map([[3002, changed]]), "later")).toEqual([]);
  });

  it("does not apply a partial full pass or a conflicting snapshot", async () => {
    for (const source of [
      async (q: object = {}) => (Object.keys(q).length ? [] : [row(1)]),
      async (q: object = {}) => (Object.keys(q).length ? [fromCard(card(1, "אחר"))] : [row(1)]),
    ]) {
      const db = dbFor([row(1), row(2)]);
      await expect(syncCustomers({ full: true, db, source, pause })).rejects.toThrow();
      expect(db.save).not.toHaveBeenCalled();
    }
  });

  it("handles a gap without an unbounded scan, and refuses a different tenant", async () => {
    const db = dbFor([row(9)]);
    const source = async ({ custId = 0 }: { custId?: number } = {}) =>
      [9, 11].includes(custId) ? [row(custId)] : [];
    expect(await syncCustomers({ db, source, pause })).toMatchObject({ changed: 1, calls: 5 });
    await expect(
      syncCustomers({ db, source: async () => [fromCard(card(9, "אחר"))], pause }),
    ).rejects.toThrow("anchor_mismatch");
    const busy = async ({ custId = 0 }: { custId?: number } = {}) => [row(custId)];
    expect((await syncCustomers({ db, source: busy, pause })).calls).toBeLessThanOrEqual(8);
  });

  it("limits an idle hourly check to two single-card reads and zero writes", async () => {
    const db = dbFor([row(9)]);
    const source = vi.fn(async () => []);
    expect(await syncCustomers({ db, source, pause })).toMatchObject({ changed: 0, calls: 2 });
    expect(db.save).not.toHaveBeenCalled();
  });

  it("makes no write for zero changes and restricts writes to the destination index", async () => {
    const request = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    const db = directory(
      { NEXT_PUBLIC_SUPABASE_URL: "https://target.test", SUPABASE_SERVICE_ROLE_KEY: "test" },
      request,
    );
    await db.save([]);
    expect(request).not.toHaveBeenCalled();
    await db.save(differences([], new Map([[7, row(7)]]), "today"));
    const [url, init] = request.mock.calls[0];
    expect(url).toBe("https://target.test/rest/v1/bina_client_index?on_conflict=customer_code");
    expect(init?.body).not.toContain("bookkeeping_no");
    expect(init?.body).not.toContain("account_manager");
  });
});
