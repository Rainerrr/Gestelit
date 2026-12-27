export type QuotePart = {
  title: string;
  size: string;
  quantity: number | null;
  pages: number | null;
  colors: number | null;
};
export type HistoricalQuote = {
  id: string;
  number: number;
  date: string | null;
  customer: string;
  code: number | null;
  title: string;
  quantity: number | null;
  price: number | null;
  currency: string | null;
  parts: QuotePart[];
  crm: [number, string][];
};
export type QuoteMatches = { rows: HistoricalQuote[]; total: number; synced: string; full: string };

// Isolate dimensions in RTL text, including copied text and downloaded drafts.
export function dimensions(text: string) {
  return text.replace(
    /\d+(?:[.,]\d+)?(?:\s*[xX*×]\s*\d+(?:[.,]\d+)?)+/g,
    (value) => "\u2066" + value.replace(/\s*[xX*×]\s*/g, "×") + "\u2069",
  );
}

export function partText(part: QuotePart) {
  return [
    dimensions(part.title),
    dimensions(part.size),
    part.pages && part.pages + " עמ׳",
    part.colors && (part.colors === 1 ? "צבע אחד" : part.colors + " צבעים"),
    part.quantity && part.quantity.toLocaleString("he-IL") + " יח׳",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function quoteDraft(q: HistoricalQuote) {
  return [dimensions(q.title), q.quantity && "כמות " + q.quantity.toLocaleString("he-IL"), ...q.parts.map(partText)]
    .filter(Boolean)
    .join("\n");
}
