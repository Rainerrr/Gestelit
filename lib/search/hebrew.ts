/**
 * Hebrew-tolerant search (one search key, identical in SQL and TypeScript).
 *
 * The same rule lives in SQL as public.he_search_key(text) (supabase/migrations/20261210230000_hebrew_search_key.sql).
 * tests/sql/hebrew-search-key.sql holds the parity fixture: tests/unit/hebrew-search.test.ts asserts every pair of it
 * against heSearchKey, and the SQL file asserts the same pairs against the database, so the two can never drift.
 *
 * Key rule:
 *  - Latin A-Z → a-z (only ASCII, so the key never depends on a database collation);
 *  - Hebrew points and cantillation (U+0591–U+05C7) removed;
 *  - final letters → regular (ך→כ ם→מ ן→נ ף→פ ץ→צ);
 *  - geresh/gershayim and quote-like characters, maqaf/hyphens/dashes, dots, commas, parentheses, whitespace and
 *    invisible direction marks removed ("נוף-ירוק" = "נוף ירוק" = "נוףירוק");
 *  - the vowel letters י and ו removed everywhere ("הבימה" = "הבמה", "תיאטרון" = "תאטרון", "וייצמן" = "ויצמן");
 *  - digits, Latin letters and everything else kept.
 */

const FINALS: Record<string, string> = { "ך": "כ", "ם": "מ", "ן": "נ", "ף": "פ", "ץ": "צ" };

/** Every character the key drops. Keep in sync with the translate() list in public.he_search_key. */
export const HE_KEY_DROPPED_CHARACTERS =
  // Hebrew points and cantillation U+0591–U+05C7 (includes maqaf U+05BE, paseq, sof pasuq).
  Array.from({ length: 0x05c7 - 0x0591 + 1 }, (_, index) => String.fromCharCode(0x0591 + index)).join("") +
  // Quote-like: ' " ` ´ ‘ ’ “ ” ׳ ״
  "'\"`\u00B4\u2018\u2019\u201C\u201D׳״" +
  // Hyphens and dashes: - ‐ ‑ ‒ – — ― −
  "-\u2010\u2011\u2012\u2013\u2014\u2015\u2212" +
  // Dots, commas, parentheses.
  ".,()" +
  // Whitespace, zero-width and direction marks.
  "\t\n\u000B\u000C\r \u00A0" +
  Array.from({ length: 0x200f - 0x2000 + 1 }, (_, index) => String.fromCharCode(0x2000 + index)).join("") +
  "\u2028\u2029\u202A\u202B\u202C\u202D\u202E\u202F\u2066\u2067\u2068\u2069\uFEFF" +
  // Vowel letters yod and vav.
  "יו";

const DROPPED = new Set(Array.from(HE_KEY_DROPPED_CHARACTERS));

/** The tolerant search key of a text (empty for null/undefined). */
export function heSearchKey(value: string | null | undefined): string {
  if (!value) return "";
  let out = "";
  for (const char of String(value)) {
    if (DROPPED.has(char)) continue;
    const code = char.charCodeAt(0);
    if (code >= 65 && code <= 90) out += String.fromCharCode(code + 32);
    else out += FINALS[char] ?? char;
  }
  return out;
}

/** Standard Israeli keyboard (SI-1452): the Hebrew letter on each Latin key. */
const QWERTY_TO_HEBREW: Record<string, string> = {
  q: "/", w: "'", e: "ק", r: "ר", t: "א", y: "ט", u: "ו", i: "ן", o: "ם", p: "פ",
  a: "ש", s: "ד", d: "ג", f: "כ", g: "ע", h: "י", j: "ח", k: "ל", l: "ך", ";": "ף", "'": ",",
  z: "ז", x: "ס", c: "ב", v: "ה", b: "נ", n: "מ", m: "צ", ",": "ת", ".": "ץ", "/": ".",
};

/** Text typed with the keyboard left on English, read as the Hebrew it was meant to be ("vcnv" → "הבמה"). */
export function qwertyToHebrew(value: string | null | undefined): string {
  if (!value) return "";
  return Array.from(String(value).toLowerCase(), (char) => QWERTY_TO_HEBREW[char] ?? char).join("");
}

/** Latin letters and no Hebrew: the user may have typed Hebrew with the wrong keyboard layout. */
export function isLatinOnlyQuery(value: string | null | undefined): boolean {
  const text = String(value ?? "");
  return /[a-z]/i.test(text) && !/[\u0590-\u05FF]/.test(text);
}

/**
 * A normalized key shorter than this matches too much ("יוסי" → "ס", "רוני" → "רנ" is inside "מורן"), so only plain
 * matching is used. Same threshold as public.he_key_contains and the he_contains operator in SQL.
 */
export const HE_MIN_KEY_LENGTH = 3;

export type HeSearchTerms = {
  /** The trimmed query, matched plainly (ILIKE / case-insensitive includes) first. */
  text: string;
  /** The tolerant key of the query, or null when it is too short to be useful. */
  key: string | null;
  /** The key of the query read through the Hebrew keyboard, only for a Latin-only query. */
  layoutKey: string | null;
};

/** The search terms for one query: plain text, tolerant key and the wrong-layout key. Null for an empty query. */
export function buildHeSearchTerms(value: string | null | undefined): HeSearchTerms | null {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const key = heSearchKey(text);
  const layout = isLatinOnlyQuery(text) ? heSearchKey(qwertyToHebrew(text)) : "";
  return {
    text,
    key: key.length >= HE_MIN_KEY_LENGTH ? key : null,
    layoutKey: layout.length >= HE_MIN_KEY_LENGTH && layout !== key ? layout : null,
  };
}

const lower = (value: string) => value.toLocaleLowerCase();

/** Plain (case-insensitive substring) or tolerant-key match. The wrong-layout reading is not tried here. */
export function matchesHebrew(haystack: string | null | undefined, needle: string | null | undefined): boolean {
  const terms = buildHeSearchTerms(needle);
  if (!terms) return true;
  const text = String(haystack ?? "");
  if (lower(text).includes(lower(terms.text))) return true;
  return terms.key !== null && heSearchKey(text).includes(terms.key);
}

/** 0 = plain match, 1 = tolerant-key match, 2 = wrong-layout match, -1 = no match. */
export function heMatchTier(haystack: string | null | undefined, terms: HeSearchTerms): 0 | 1 | 2 | -1 {
  const text = String(haystack ?? "");
  if (lower(text).includes(lower(terms.text))) return 0;
  const key = heSearchKey(text);
  if (terms.key !== null && key.includes(terms.key)) return 1;
  if (terms.layoutKey !== null && key.includes(terms.layoutKey)) return 2;
  return -1;
}

/**
 * Filters a list in memory: plain matches first, then tolerant-key matches, each in the original order. The
 * wrong-layout reading is used only when nothing else matched. An empty query returns the list unchanged.
 */
export function filterHebrew<T>(items: readonly T[], needle: string | null | undefined, text: (item: T) => string | Array<string | null | undefined>): T[] {
  const terms = buildHeSearchTerms(needle);
  if (!terms) return [...items];
  const tiers: [T[], T[], T[]] = [[], [], []];
  for (const item of items) {
    const value = text(item);
    const values = Array.isArray(value) ? value : [value];
    const tier = values.reduce<number>((best, entry) => {
      const found = heMatchTier(entry, terms);
      return found >= 0 && (best < 0 || found < best) ? found : best;
    }, -1);
    if (tier >= 0) tiers[tier].push(item);
  }
  const found = [...tiers[0], ...tiers[1]];
  return found.length ? found : tiers[2];
}

/** LIKE pattern for a key: wildcard characters a user typed are dropped (the key has no spaces, commas or quotes). */
export function heKeyPattern(key: string): string {
  return `%${key.replace(/[%_*\\]/g, "")}%`;
}

/**
 * PostgREST filters for a search over text columns. Each keyed column has a computed field
 * "<column>_search_key" (public.he_search_key of the column) created in the search-key migration.
 */
export type HeSearchSpec = {
  /** The plain ILIKE pattern, exactly as the call site built it before (e.g. "%הבמה%"). */
  pattern: string | null;
  /** Columns matched plainly with ILIKE. */
  ilike: string[];
  /** Columns that also match by tolerant key (must have a <column>_search_key computed field). */
  keyed: string[];
  /** Equality alternatives of the plain tier (a code or number typed in the box). */
  eq?: Array<[column: string, value: string | number]>;
};

/** The plain tier as one or-filter: identical to what the call sites sent before. */
export function hePlainOr(spec: HeSearchSpec): string | null {
  const parts = [
    ...(spec.pattern ? spec.ilike.map((column) => `${column}.ilike.${spec.pattern}`) : []),
    ...(spec.eq ?? []).map(([column, value]) => `${column}.eq.${value}`),
  ];
  return parts.length ? parts.join(",") : null;
}

/** Key tier: any keyed column whose key contains the query key. */
export function heKeyOr(spec: HeSearchSpec, key: string | null): string | null {
  if (!key || !spec.keyed.length) return null;
  const pattern = heKeyPattern(key);
  if (pattern === "%%") return null;
  return spec.keyed.map((column) => `${column}_search_key.like.${pattern}`).join(",");
}

/** Or-filters that exclude the plain tier (so the key tier adds only new rows). Each entry is ANDed. */
export function heNotPlainOr(spec: HeSearchSpec): string[] {
  return [
    ...(spec.pattern ? spec.ilike.map((column) => `${column}.is.null,${column}.not.ilike.${spec.pattern}`) : []),
    ...(spec.eq ?? []).map(([column, value]) => `${column}.is.null,${column}.neq.${value}`),
  ];
}

type QueryResult = { data: unknown[] | null; error: { message: string } | null; count?: number | null };
/** The parts of a supabase-js select builder the tiered search needs. */
export type HeQuery<Q> = PromiseLike<QueryResult> & { or(filters: string): Q; range(from: number, to: number): Q };

export type HeTier = "none" | "plain" | "normalized" | "layout";

/**
 * Runs a list search in tiers so an exact match is never dropped and comes first:
 *  1. plain matches (the filter the call site always sent), in the query's own order;
 *  2. then rows that match only by tolerant key, in the same order;
 *  3. only when 1 and 2 found nothing and the query is Latin-only: rows matching the wrong-layout reading.
 * Paging stays consistent: the plain rows fill the first positions, the key-only rows follow. With no
 * search terms the query runs once, unchanged. `build` must return a fresh query (select, filters, order) each time.
 */
export async function heTieredSearch<Row, Q extends HeQuery<Q>>(options: {
  build: () => Q;
  spec: HeSearchSpec;
  terms: HeSearchTerms | null;
  offset?: number;
  limit: number;
}): Promise<{ rows: Row[]; count: number; tier: HeTier }> {
  const offset = Math.max(0, options.offset ?? 0);
  const limit = Math.max(1, options.limit);
  const run = async (query: Q, from: number, size: number) => {
    const { data, error, count } = await query.range(from, from + size - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as Row[];
    return { rows, count: typeof count === "number" ? count : null };
  };
  const plainOr = hePlainOr(options.spec);
  if (!options.terms || !plainOr) {
    const result = await run(options.build(), offset, limit);
    return { rows: result.rows, count: result.count ?? offset + result.rows.length, tier: "none" };
  }
  const plain = await run(options.build().or(plainOr), offset, limit);
  // Rows of the plain tier in total; without a count, a short page tells us it ended.
  const plainTotal = plain.count ?? (plain.rows.length < limit ? offset + plain.rows.length : Number.POSITIVE_INFINITY);
  const keyOr = heKeyOr(options.spec, options.terms.key);
  let rows = plain.rows;
  let keyTotal = 0;
  if (keyOr && Number.isFinite(plainTotal) && offset + limit > plainTotal) {
    let query = options.build().or(keyOr);
    for (const exclusion of heNotPlainOr(options.spec)) query = query.or(exclusion);
    const keyOffset = Math.max(0, offset - plainTotal);
    const keyRows = await run(query, keyOffset, limit - rows.length);
    rows = [...rows, ...keyRows.rows];
    keyTotal = keyRows.count ?? keyOffset + keyRows.rows.length;
  }
  if (Number.isFinite(plainTotal) && plainTotal + keyTotal === 0) {
    const layoutOr = heKeyOr(options.spec, options.terms.layoutKey);
    if (layoutOr) {
      const layout = await run(options.build().or(layoutOr), offset, limit);
      if (layout.rows.length || (layout.count ?? 0) > 0)
        return { rows: layout.rows, count: layout.count ?? offset + layout.rows.length, tier: "layout" };
    }
    return { rows: [], count: 0, tier: "plain" };
  }
  const count = Number.isFinite(plainTotal) ? plainTotal + keyTotal : (plain.count ?? offset + rows.length);
  return { rows, count, tier: keyTotal > 0 ? "normalized" : "plain" };
}

/**
 * Filter-style search (dashboards whose totals must stay comparable): the plain filter when anything matches it,
 * otherwise the tolerant key, otherwise the wrong-layout reading. Returns the or-filter to apply, or null for none.
 * `hasRows(filter)` reports whether any row matches a filter (a head count on the same source).
 */
export async function heFallbackFilter(
  spec: HeSearchSpec,
  terms: HeSearchTerms | null,
  hasRows: (filter: string) => Promise<boolean>,
): Promise<{ filter: string | null; tier: HeTier }> {
  const plainOr = hePlainOr(spec);
  if (!terms || !plainOr) return { filter: plainOr, tier: "none" };
  if (await hasRows(plainOr)) return { filter: plainOr, tier: "plain" };
  const keyOr = heKeyOr(spec, terms.key);
  if (keyOr && (await hasRows(keyOr))) return { filter: keyOr, tier: "normalized" };
  const layoutOr = heKeyOr(spec, terms.layoutKey);
  if (layoutOr && (await hasRows(layoutOr))) return { filter: layoutOr, tier: "layout" };
  return { filter: plainOr, tier: "plain" };
}
