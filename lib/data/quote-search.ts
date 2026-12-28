import type { HistoricalQuote } from "@/lib/sales/bina-quotes";
import { isIsoDate } from "@/lib/sales/dates";

export type SourceQuote = HistoricalQuote & { rep: string };
type Viewer = { team: boolean; cards: Set<number>; aliases: Set<string> };
export type QuoteFilter = {
  q?: string;
  customer?: string;
  number?: number;
  quantity?: number;
  size?: string;
  pages?: number;
  from?: string;
  to?: string;
  client?: string;
  similar?: string;
  doc?: string;
  offset?: number;
};

function normalize(text: string) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u0591-\u05c7"'״׳]/g, "")
    .replace(/(\d),(?=\d{3}\b)/g, "$1")
    .replace(/(\d)\s*[x×*]\s*(?=\d)/g, "$1x")
    .replace(/[^\p{L}\p{N}.]+/gu, " ")
    .trim();
}

export function indexQuote(row: SourceQuote) {
  const customer = normalize([row.customer, ...row.crm.map((c) => c[1])].join(" "));
  const text = normalize(
    [
      customer,
      row.number,
      row.title,
      row.quantity,
      ...row.parts.flatMap((p) => [p.title, p.size, p.pages, p.quantity]),
    ].join(" "),
  );
  return { row, customer, text };
}
type Entry = ReturnType<typeof indexQuote>;

export function parseQuoteFilter(raw: Record<string, unknown>): QuoteFilter {
  const out: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value == null || value === "") continue;
    if (
      ["number", "pages", "quantity", "offset"].includes(key) &&
      /^\d{1,9}$/.test(String(value)) &&
      (typeof value === "number" || typeof value === "string") &&
      (Number(value) > 0 || key === "offset")
    )
      out[key] = Number(value);
    else if (
      typeof value === "string" &&
      ((["customer", "q", "size"].includes(key) && value.length <= 150) ||
        (["from", "to"].includes(key) && isIsoDate(value)) ||
        (key === "client" && /^(bina|crm):[1-9]\d{0,9}$/.test(value)) ||
        ((key === "similar" || key === "doc") && /^(print|sales)-\d{1,10}$/.test(value)))
    )
      out[key] = value;
    else throw new Error("SALES_QUOTE_SEARCH_INVALID");
  }
  if (out.from && out.to && out.from > out.to) throw new Error("SALES_QUOTE_SEARCH_INVALID");
  return out;
}

function canSee(q: SourceQuote, viewer: Viewer) {
  return viewer.team || (q.code !== null ? viewer.cards.has(q.code) : !!q.rep && viewer.aliases.has(q.rep));
}

// Compare one component at a time. Matching a cover size and a different inside page count is misleading.
function likeness(a: SourceQuote, b: SourceQuote, sizeKey: (s: string) => string) {
  if (a.id === b.id) return 0;
  let best = 0;
  for (const p of a.parts)
    for (const other of b.parts) {
      const size = !!p.size && sizeKey(p.size) === sizeKey(other.size);
      const pages = !!p.pages && p.pages === other.pages;
      const title = !!p.title && p.title === other.title;
      if (title || (size && (pages || !p.pages)))
        best = Math.max(
          best,
          Number(size) * 3 + Number(pages) * 3 + Number(title) * 2 + Number(!!p.colors && p.colors === other.colors),
        );
    }
  if (a.title && a.title === b.title) best += 4;
  return best ? best + Number(!!a.quantity && a.quantity === b.quantity) + Number(a.code !== null && a.code === b.code) : 0;
}

export function findQuotes(entries: Entry[], viewer: Viewer, f: QuoteFilter, limit = 15) {
  const words = normalize(f.q ?? "")
    .split(" ")
    .filter(Boolean);
  const customer = normalize(f.customer ?? "");
  const size = normalize(f.size ?? "");
  const ref = f.similar ? entries.find((e) => e.row.id === f.similar && canSee(e.row, viewer))?.row : null;
  if (f.similar && !ref) throw new Error("SALES_QUOTE_NOT_FOUND");
  // Sizes repeat across most components. Normalize each distinct size once per search.
  const normalizedSizes = new Map<string, string>();
  function sizeKey(s: string) {
    const known = normalizedSizes.get(s);
    if (known !== undefined) return known;
    const key = normalize(s);
    normalizedSizes.set(s, key);
    return key;
  }
  const matches: { row: SourceQuote; score: number }[] = [];
  for (const { row, customer: name, text } of entries) {
    if (!canSee(row, viewer)) continue;
    if (f.client && !(row.code && f.client === "bina:" + row.code) && !row.crm.some(([id]) => f.client === "crm:" + id))
      continue;
    if (f.doc && row.id !== f.doc) continue;
    if (f.number && f.number !== row.number) continue;
    if ((f.from && (!row.date || row.date < f.from)) || (f.to && (!row.date || row.date > f.to))) continue;
    if (customer && !name.includes(customer)) continue;
    if (words.some((word) => (/^\d+$/.test(word) ? !(" " + text + " ").includes(" " + word + " ") : !text.includes(word))))
      continue;
    if (f.quantity && row.quantity !== f.quantity && !row.parts.some((p) => p.quantity === f.quantity)) continue;
    if (
      (size || f.pages) &&
      !row.parts.some((p) => (!size || size === sizeKey(p.size)) && (!f.pages || f.pages === p.pages))
    )
      continue;
    const score = ref ? likeness(ref, row, sizeKey) : 1;
    if (score) matches.push({ row, score });
  }
  // Source index is newest first. Preserve that order for tied similarity scores.
  if (ref) matches.sort((a, b) => b.score - a.score);
  const offset = f.offset ?? 0;
  const rows = matches.slice(offset, offset + limit).map(({ row }) => {
    const { rep, ...safe } = row;
    void rep;
    // BINA quotes are always in shekels, including archived rows with a blank source field.
    return { ...safe, currency: "ILS" };
  });
  return { rows, total: matches.length };
}
