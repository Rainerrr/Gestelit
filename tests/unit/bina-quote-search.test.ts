import { describe, expect, it } from "vitest";
import { findQuotes, indexQuote, parseQuoteFilter, type SourceQuote } from "@/lib/data/quote-search";
import { quoteDraft } from "@/lib/sales/bina-quotes";
import { quoteHistoryTool, quoteQuery, verifiedQuoteRefs } from "@/lib/ai/tools/quote-history";

const common: SourceQuote = {
  id: "print-125",
  number: 125,
  code: null,
  customer: "לקוח הדגמה",
  rep: "נציג א",
  date: "2026-08-03",
  title: "ספר כריכה בחום",
  price: 2540,
  currency: null,
  quantity: 2000,
  parts: [
    { title: "פנים", quantity: 2000, pages: 96, size: "21*15", colors: 1 },
    { title: "עטיפה מבריקה", quantity: 2000, pages: 4, size: "22*16", colors: 4 },
  ],
  crm: [[12, "דפוס לדוגמה"]],
};
const data = [
  common,
  { ...common, id: "print-126", number: 126, rep: "נציג ב", crm: [] },
  { ...common, id: "sales-125", code: 321, rep: "", crm: [], date: null },
].map(indexQuote);
const mine = { team: false, aliases: new Set(["נציג א"]), cards: new Set([50319]) };
const admin = { ...mine, team: true };
describe("BINA quote history", () => {
  it("matches Hebrew specs and alternate dimension separators on the same component", () => {
    expect(findQuotes(data, mine, { customer: "דפוס לדוגמה", q: "ספר 2,000", size: "21 × 15", pages: 96 }).total).toBe(1);
    expect(findQuotes(data, mine, { size: "22x16", pages: 96 }).total).toBe(0);
    expect(findQuotes(data, mine, { q: "200" }).total).toBe(0);
    expect(findQuotes(data, mine, { client: "crm:12" }).total).toBe(1);
  });
  it("keeps shared codes, similar quotes, counts and rep names scoped", () => {
    expect(findQuotes(data, mine, { client: "bina:50319" }).total).toBe(0);
    expect(findQuotes(data, mine, { similar: common.id }).total).toBe(0);
    expect(() => findQuotes(data, mine, { similar: "print-126" })).toThrow("NOT_FOUND");
    expect(findQuotes(data, mine, {}).rows[0]).not.toHaveProperty("rep");
    expect(findQuotes(data, { ...mine, cards: new Set([321]) }, { client: "bina:321" }).total).toBe(1);
    expect(findQuotes(data, admin, { similar: common.id }).total).toBe(2);
  });
  it("distinguishes series and keeps unknown dates outside date windows", () => {
    expect(findQuotes(data, admin, { number: 125 }).total).toBe(2);
    expect(findQuotes(data, admin, { number: 125, from: "2026-08-03", to: "2026-08-03" }).total).toBe(1);
    expect(findQuotes(data, admin, { offset: 2 }, 1).rows.length).toBe(1);
  });
  it("forbids untrusted identity, scope, malformed filters and purchasing access", async () => {
    for (const f of [
      { scope: "team" },
      { offset: -10 },
      { client: "anything" },
      { from: "2026-04-31" },
      { pages: ["123"] },
      { number: "NaN" },
    ])
      expect(() => parseQuoteFilter(f)).toThrow("INVALID");
    await expect(quoteHistoryTool.run({}, { identity: "other", role: "purchasing" })).rejects.toThrow("FORBIDDEN");
    await expect(quoteQuery({ team: true }, { id: "rep", team: false })).rejects.toThrow("INVALID");
  });
  it("links only quoted results and checks permissions again for a direct link", () => {
    const result = {
      source: "bina_quote_history",
      rows: [common],
      scannedRows: 1,
      sourceTruncated: false,
      outputTruncated: false,
      freshness: null,
    };
    expect(verifiedQuoteRefs([result], "הצעות 125, 1234")).toEqual(["print-125"]);
    expect(verifiedQuoteRefs([result], "הצעה 1254")).toEqual([]);
    expect(findQuotes(data, mine, { doc: "sales-125" }).total).toBe(0);
    expect(findQuotes(data, admin, { doc: "sales-125" }).total).toBe(1);
  });
  it("copies specs without carrying a quote number, customer or status", () => {
    expect(quoteDraft(common)).toContain("\u206621×15\u2069");
    expect(quoteDraft(common)).toContain("עטיפה מבריקה");
    expect(quoteDraft(common)).not.toContain("125");
    expect(quoteDraft(common)).not.toContain(common.customer);
  });
});

it("returns ILS for existing private quote snapshots that omitted currency", () => {
  const result = findQuotes(data, mine, { number: 125 });
  expect(result.rows[0]).toMatchObject({ price: 2540, currency: "ILS" });
});
