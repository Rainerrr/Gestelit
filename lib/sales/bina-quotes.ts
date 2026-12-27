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

export function partText(part: QuotePart) {
  return [
    part.title,
    part.size.replace(/(\d)\s*[*xX]\s*(?=\d)/g, "$1×"),
    part.pages && part.pages + " עמ׳",
    part.colors && (part.colors === 1 ? "צבע אחד" : part.colors + " צבעים"),
    part.quantity && part.quantity.toLocaleString("he-IL") + " יח׳",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function quoteDraft(q: HistoricalQuote) {
  return [q.title, q.quantity && "כמות " + q.quantity.toLocaleString("he-IL"), ...q.parts.map(partText)]
    .filter(Boolean)
    .join("\n");
}
