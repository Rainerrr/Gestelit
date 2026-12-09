import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  HE_KEY_DROPPED_CHARACTERS,
  buildHeSearchTerms,
  filterHebrew,
  heKeyOr,
  heNotPlainOr,
  hePlainOr,
  heSearchKey,
  heTieredSearch,
  isLatinOnlyQuery,
  matchesHebrew,
  qwertyToHebrew,
  type HeSearchSpec,
} from "@/lib/search/hebrew";
import { hebrewRetryPlans, runWithHebrewRetry } from "@/lib/ai/query/he-retry";
import { isNamedIn, planContext, searchPages, type MemoryPageIndex } from "@/lib/ai/memory/core";
import { isLikelySameClientName } from "@/lib/data/bina-client-onboarding";

/** Decodes a SQL string literal: '...' (doubled quotes) or U&'...' (\XXXX escapes). */
const decodeSqlLiteral = (literal: string): string => {
  const unicode = literal.startsWith("U&");
  const body = literal.slice(unicode ? 3 : 1, -1).replace(/''/g, "'");
  return unicode ? body.replace(/\\([0-9A-Fa-f]{4})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))) : body;
};
const LITERAL = String.raw`(?:U&)?'(?:[^']|'')*'`;

/** The parity fixture: the same pairs the SQL file asserts against public.he_search_key. */
const fixture = (() => {
  const sql = readFileSync("tests/sql/hebrew-search-key.sql", "utf8");
  const values = sql.slice(sql.indexOf("FROM (VALUES"), sql.indexOf(") AS t(input, expected)"));
  const row = new RegExp(String.raw`^\s*\((${LITERAL}),\s*(${LITERAL})\)`, "gm");
  return [...values.matchAll(row)].map((match) => ({ input: decodeSqlLiteral(match[1]), expected: decodeSqlLiteral(match[2]) }));
})();

describe("heSearchKey: SQL/TS parity fixture", () => {
  it("has the shared fixture (~40 strings)", () => {
    expect(fixture.length).toBeGreaterThanOrEqual(40);
    expect(fixture.find((item) => item.input === "תיאטרון הבמה")?.expected).toBe("תאטרנהבמה");
  });
  it.each(fixture.map((item) => [JSON.stringify(item.input), item]))("key of %s", (_, item) => {
    expect(heSearchKey(item.input)).toBe(item.expected);
  });
  it("the SQL translate() list drops exactly the characters the TS rule drops", () => {
    const migration = readFileSync("supabase/migrations/20261210230000_hebrew_search_key.sql", "utf8");
    const call = migration.match(new RegExp(String.raw`translate\(value,\s*(${LITERAL}),\s*(${LITERAL})\)`));
    expect(call).not.toBeNull();
    const from = decodeSqlLiteral(call![1]);
    const to = decodeSqlLiteral(call![2]);
    expect(to).toBe("abcdefghijklmnopqrstuvwxyzכמנפצ");
    expect(from.slice(0, to.length)).toBe("ABCDEFGHIJKLMNOPQRSTUVWXYZךםןףץ");
    expect(new Set(from.slice(to.length))).toEqual(new Set(HE_KEY_DROPPED_CHARACTERS));
  });
});

describe("heSearchKey rule", () => {
  it("treats full and defective spelling as the same", () => {
    expect(heSearchKey("הבימה")).toBe(heSearchKey("הבמה"));
    expect(heSearchKey("תיאטרון")).toBe(heSearchKey("תאטרון"));
    expect(heSearchKey("וייצמן")).toBe(heSearchKey("ויצמן"));
  });
  it("joins hyphenated, spaced and glued names", () => {
    expect(new Set(["נוף-ירוק", "נוף ירוק", "נוףירוק"].map(heSearchKey)).size).toBe(1);
  });
  it("keeps digits and Latin, lower-cases ASCII only", () => {
    expect(heSearchKey("PKA 91025")).toBe("pka91025");
    expect(heSearchKey(null)).toBe("");
  });
});

describe("wrong keyboard layout", () => {
  it("reads Latin typing through the Israeli layout", () => {
    expect(qwertyToHebrew("vcnv")).toBe("הבמה");
    expect(qwertyToHebrew("VCNV")).toBe("הבמה");
    expect(qwertyToHebrew("ktk")).toBe("לאל");
    expect(qwertyToHebrew("tbh")).toBe("אני");
  });
  it("only a Latin-only query gets a layout key", () => {
    expect(isLatinOnlyQuery("vcnv")).toBe(true);
    expect(isLatinOnlyQuery("הבמה")).toBe(false);
    expect(isLatinOnlyQuery("91025")).toBe(false);
    expect(buildHeSearchTerms("vcnv")).toEqual({ text: "vcnv", key: "vcnv", layoutKey: "הבמה" });
    expect(buildHeSearchTerms("91025")).toEqual({ text: "91025", key: "91025", layoutKey: null });
    expect(buildHeSearchTerms("הבימה")).toEqual({ text: "הבימה", key: "הבמה", layoutKey: null });
  });
  it("drops keys too short to be useful and empty queries", () => {
    expect(buildHeSearchTerms("  ")).toBeNull();
    expect(buildHeSearchTerms("יו")?.key).toBeNull();
    expect(buildHeSearchTerms("יוסי")?.key).toBeNull();
    // "רוני" → "רנ" would sit inside "מורן": a 2-letter key is too broad (same threshold as SQL he_key_contains).
    expect(buildHeSearchTerms("רוני")?.key).toBeNull();
    expect(filterHebrew(["מורן דהן", "רוני כהן"], "רוני", (name) => name)).toEqual(["רוני כהן"]);
  });
});

describe("in-memory matching", () => {
  it("matchesHebrew: plain or tolerant", () => {
    expect(matchesHebrew("תיאטרון הבמה", "הבימה")).toBe(true);
    expect(matchesHebrew("תאטרון הבימה", "תיאטרון")).toBe(true);
    expect(matchesHebrew("Gestelit Print", "print")).toBe(true);
    expect(matchesHebrew("דפוס כהן", "הבימה")).toBe(false);
    expect(matchesHebrew("anything", "")).toBe(true);
  });
  it("filterHebrew: plain matches first, tolerant after, layout only when nothing matched", () => {
    const items = ["הבמה בע\"מ", "תאטרון הבימה", "דפוס כהן", "הבימה"];
    expect(filterHebrew(items, "הבימה", (item) => item)).toEqual(["תאטרון הבימה", "הבימה", "הבמה בע\"מ"]);
    expect(filterHebrew(items, "vcnv", (item) => item)).toEqual(["הבמה בע\"מ", "תאטרון הבימה", "הבימה"]);
    expect(filterHebrew(["ABC Ltd", "שנב"], "abc", (item) => item)).toEqual(["ABC Ltd"]);
    expect(filterHebrew(items, "", (item) => item)).toEqual(items);
  });
});

describe("PostgREST filters", () => {
  const spec: HeSearchSpec = { pattern: "%הבימה%", ilike: ["customer_name", "title"], keyed: ["customer_name"], eq: [["work_order_id", 91025]] };
  it("keeps the plain filter identical and adds key / exclusion filters", () => {
    expect(hePlainOr(spec)).toBe("customer_name.ilike.%הבימה%,title.ilike.%הבימה%,work_order_id.eq.91025");
    expect(heKeyOr(spec, "הבמה")).toBe("customer_name_search_key.like.%הבמה%");
    expect(heKeyOr(spec, "%_")).toBeNull();
    expect(heNotPlainOr(spec)).toEqual([
      "customer_name.is.null,customer_name.not.ilike.%הבימה%",
      "title.is.null,title.not.ilike.%הבימה%",
      "work_order_id.is.null,work_order_id.neq.91025",
    ]);
  });
});

type FakeResult = { data: unknown[]; error: null; count: number | null };
/** A fake supabase-js select builder: every await answers with the next programmed result. */
const fakeQueries = (results: Array<{ data: unknown[]; count?: number }>) => {
  const log: Array<{ ors: string[]; range: [number, number] | null }> = [];
  const build = () => {
    const entry = { ors: [] as string[], range: null as [number, number] | null };
    log.push(entry);
    const query = {
      or(filter: string) { entry.ors.push(filter); return query; },
      range(from: number, to: number) { entry.range = [from, to]; return query; },
      then<T1 = FakeResult, T2 = never>(
        onfulfilled?: ((value: FakeResult) => T1 | PromiseLike<T1>) | null,
        onrejected?: ((reason: unknown) => T2 | PromiseLike<T2>) | null,
      ) {
        const next = results.shift() ?? { data: [] };
        return Promise.resolve<FakeResult>({ data: next.data, error: null, count: next.count ?? null }).then(onfulfilled, onrejected);
      },
    };
    return query;
  };
  return { build, log };
};

describe("heTieredSearch", () => {
  const spec: HeSearchSpec = { pattern: "%הבימה%", ilike: ["customer_name"], keyed: ["customer_name"] };
  it("runs the query once, unchanged, without a search", async () => {
    const { build, log } = fakeQueries([{ data: [1, 2], count: 2 }]);
    const result = await heTieredSearch({ build, spec: { ...spec, pattern: null }, terms: null, limit: 10 });
    expect(result).toEqual({ rows: [1, 2], count: 2, tier: "none" });
    expect(log).toEqual([{ ors: [], range: [0, 9] }]);
  });
  it("puts plain matches first and adds key-only matches after them", async () => {
    const { build, log } = fakeQueries([{ data: ["exact"], count: 1 }, { data: ["variant-a", "variant-b"], count: 2 }]);
    const result = await heTieredSearch({ build, spec, terms: buildHeSearchTerms("הבימה"), limit: 10 });
    expect(result).toEqual({ rows: ["exact", "variant-a", "variant-b"], count: 3, tier: "normalized" });
    expect(log[0].ors).toEqual(["customer_name.ilike.%הבימה%"]);
    expect(log[1].ors).toEqual(["customer_name_search_key.like.%הבמה%", "customer_name.is.null,customer_name.not.ilike.%הבימה%"]);
    expect(log[1].range).toEqual([0, 8]);
  });
  it("never lets tolerant matches push out a full page of exact ones", async () => {
    const { build, log } = fakeQueries([{ data: ["a", "b"], count: 5 }]);
    const result = await heTieredSearch({ build, spec, terms: buildHeSearchTerms("הבימה"), limit: 2 });
    expect(result.rows).toEqual(["a", "b"]);
    expect(result.count).toBe(5);
    expect(log).toHaveLength(1);
  });
  it("pages consistently across the two tiers", async () => {
    const { build, log } = fakeQueries([{ data: [], count: 3 }, { data: ["v1", "v2"], count: 4 }]);
    const result = await heTieredSearch({ build, spec, terms: buildHeSearchTerms("הבימה"), offset: 4, limit: 2 });
    expect(log[1].range).toEqual([1, 2]);
    expect(result).toEqual({ rows: ["v1", "v2"], count: 7, tier: "normalized" });
  });
  it("tries the wrong-layout reading only when nothing matched", async () => {
    const { build, log } = fakeQueries([{ data: [], count: 0 }, { data: [], count: 0 }, { data: ["הבמה"], count: 1 }]);
    const result = await heTieredSearch({ build, spec: { ...spec, pattern: "%vcnv%" }, terms: buildHeSearchTerms("vcnv"), limit: 10 });
    expect(result).toEqual({ rows: ["הבמה"], count: 1, tier: "layout" });
    expect(log[2].ors).toEqual(["customer_name_search_key.like.%הבמה%"]);
  });
});

describe("AI query fallback (he_contains)", () => {
  const plan = { dataset: "sales_orders", filters: [{ column: "customer_name", op: "contains", value: "הבימה" }, { column: "is_open", op: "eq", value: "true" }] };
  it("builds the tolerant plan, and a layout plan only for Latin values", () => {
    expect(hebrewRetryPlans(plan)).toEqual([{ retry: "normalized", plan: { ...plan, filters: [{ column: "customer_name", op: "he_contains", value: "הבימה" }, plan.filters[1]] } }]);
    const latin = { filters: [{ column: "customer_name", op: "contains", value: "vcnv" }] };
    expect(hebrewRetryPlans(latin).map((item) => item.plan.filters[0])).toEqual([
      { column: "customer_name", op: "he_contains", value: "vcnv" },
      { column: "customer_name", op: "he_contains", value: "הבמה" },
    ]);
    expect(hebrewRetryPlans({ filters: [{ column: "x", op: "eq", value: 1 }] })).toEqual([]);
  });
  it("keeps the original result when it matched, retries only when nothing matched", async () => {
    const seen: string[] = [];
    const run = async (candidate: typeof plan) => { seen.push(candidate.filters[0].op); return { rows: [1], scannedRows: candidate.filters[0].op === "contains" ? 3 : 9 }; };
    expect((await runWithHebrewRetry(plan, run)).retry).toBeNull();
    expect(seen).toEqual(["contains"]);
    const empty = async (candidate: typeof plan) => ({ rows: [], scannedRows: candidate.filters[0].op === "contains" ? 0 : 2 });
    const retried = await runWithHebrewRetry(plan, empty);
    expect(retried.retry).toBe("normalized");
    expect(retried.result.scannedRows).toBe(2);
  });
});

describe("AI memory entity matching", () => {
  const page = (title: string, extra: Partial<MemoryPageIndex> = {}): MemoryPageIndex => ({
    id: title, title, slug: title, kind: "customer", pinned: false, ref: null, aliases: [], links: [], link_slugs: [],
    created_at: "2026-12-01", updated_at: "2026-12-01", ...extra,
  });
  it("finds a customer named with another spelling, still as whole words", () => {
    expect(isNamedIn("תיאטרון הבמה", "מה המצב עם תאטרון הבימה?")).toBe(true);
    expect(isNamedIn("תיאטרון הבמה", "שלחנו לתאטרון הבימה")).toBe(true);
    expect(isNamedIn("נוף ירוק", "הזמנה של נוף-ירוק")).toBe(true);
    expect(isNamedIn("נוי", "נויגרטן")).toBe(false);
    expect(isNamedIn("נוי", "ני")).toBe(false);
    expect(isNamedIn("1234", "לקוח 12345")).toBe(false);
  });
  it("seeds the page for a screen filter written differently", () => {
    const plan = planContext([page("תיאטרון הבמה"), page("דפוס כהן")], { screen: { filters: { customer: "תאטרון הבימה" } } });
    expect(plan.seed.map((item) => item.title)).toEqual(["תיאטרון הבמה"]);
  });
  it("searchPages scores a spelling variant", () => {
    const found = searchPages([{ id: "1", title: "תיאטרון הבמה", kind: "customer", body: "מעדיפים נייר ממוחזר", aliases: [] }], "הבימה");
    expect(found.map((item) => item.id)).toEqual(["1"]);
  });
});

describe("new-client similar-name check", () => {
  it("treats full and defective spelling as a likely duplicate", () => {
    expect(isLikelySameClientName("תיאטרון הבימה", "תאטרון הבמה")).toBe(true);
    expect(isLikelySameClientName("דפוס כהן", "תאטרון הבמה")).toBe(false);
  });
});
