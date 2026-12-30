import { paperPurchaseSpec, paperSheetSpec, tonsFromSheets } from "@/lib/paper/sheet-spec";
import { israelToday } from "@/lib/procurement/range";
import { billable, documents, sourceBlock, sourceIndex, type Header, type Matched } from "./purchase-archive";

type Price = { price: number; currency: string; low: number | null; high: number | null };
export type PaperHeader = Header & { prices?: Price[]; priceReview?: boolean; termsReview?: boolean };
const sku = (item?: string) => item?.trim().replace(/^y\.?/i, "").toLowerCase() ?? "";
const round = (n: number, digits = 2) => Number(n.toFixed(digits));
const sum = (xs: (number | null)[], d = 2) =>
  xs.length && xs.every((x) => x !== null)
    ? round(
        xs.reduce<number>((s, x) => s + x!, 0),
        d,
      )
    : null;
// Confirmed by purchasing for these exact work-year, supplier, order, SKU and quantity combinations only.
const tonnes = new Set([
  "2026/60305/24464/650.070.070.058/75",
  "2026/623116/26497/310.148.072.102/10",
  "2026/623116/26497/310.148.089.057/15",
  "2026/623116/26697/500.115.088.063/25",
]);
function paperLine(h: PaperHeader, r: Matched) {
  const { l } = r;
  const item = sku(l.item);
  const spec = paperPurchaseSpec(l.item) ?? { gsm: null, widthCm: null, heightCm: null, lengthCm: null };
  const description = paperSheetSpec(null, l.label);
  const conflict = !!(
    spec.widthCm &&
    spec.heightCm &&
    description.widthCm &&
    description.heightCm &&
    !(
      (spec.widthCm === description.widthCm && spec.heightCm === description.heightCm) ||
      (spec.widthCm === description.heightCm && spec.heightCm === description.widthCm)
    )
  );
  const weight =
    tonnes.has([h.yr, h.vendor, h.doc, item, l.qty].join("/")) || /^(טון|טונות|ton|mt)$/i.test(l.unit ?? "");
  const sheets =
    !weight && l.qty && l.qty > 0 && Number.isInteger(l.qty) && (l.qty >= 100 || /גיליו?ן|גליון/.test(l.unit ?? ""))
      ? l.qty
      : null;
  const tons = weight ? (l.qty ?? null) : tonsFromSheets(sheets, spec);
  const possible =
    h.prices?.filter((p) => p.low == null || (spec.gsm != null && spec.gsm >= p.low && spec.gsm <= p.high!)) ?? [];
  const p = !h.priceReview && possible.length === 1 ? possible[0] : null;
  return {
    item: l.item,
    label: l.label,
    complete: /^y/i.test(l.item ?? ""),
    sheets,
    quantity: l.qty,
    weight,
    conflict,
    gsm: spec.gsm,
    width: spec.widthCm,
    length: spec.lengthCm,
    tons: tons == null ? null : round(tons, 8),
    price: p?.price ?? null,
    currency: p?.currency ?? null,
    estimated: tons != null && p ? round(tons * p.price, 8) : null,
  };
}
export function paperOrder(h: PaperHeader, orderRows: Matched[], invoiceRows: Matched[]) {
  const items = orderRows.filter((x) => x.l.item && x.l.item !== "_" && (x.l.qty ?? 0) > 0);
  const lines = items.map((r) => {
    const facts = paperLine(h, r);
    const code = sku(r.l.item);
    const unique = items.filter((i) => sku(i.l.item) === code).length === 1;
    const matched = invoiceRows.filter((i) => sku(i.l.item) === code);
    const invoices = unique ? matched : [];
    const actualILS = sum(invoices.map((i) => (i.ils ? (i.l.amount ?? null) : null)));
    const amounts = invoices.map((i) => {
      if (i.unit === "טון (הערכה)" || /^(טון|טונות|ton|mt)$/i.test(i.unit ?? "")) return i.l.qty ?? null;
      if (i.unit === "גיליון (מחושב)" || /גיליון|גליון/.test(i.unit ?? ""))
        return tonsFromSheets(i.l.qty, paperPurchaseSpec(i.l.item) ?? { gsm: null, widthCm: null, heightCm: null });
      return null;
    });
    const invoicedTons = sum(amounts, 6);
    const rates = invoices.map((i) => (i.l.currency === "$" ? "USD" : i.l.currency));
    const fx =
      facts.currency === "ILS"
        ? 1
        : invoices.length &&
            invoices.every((i, n) => rates[n] === facts.currency && i.l.fx === invoices[0].l.fx && i.l.fx! > 0)
          ? invoices[0].l.fx!
          : null;
    const estimateILS = facts.estimated != null && fx ? facts.estimated * fx : null;
    const delta = estimateILS != null && actualILS != null ? round(actualILS - estimateILS) : null;
    const priceDelta =
      actualILS != null && invoicedTons && fx && facts.price
        ? round(actualILS / fx / invoicedTons - facts.price)
        : null;
    return {
      ...facts,
      actualILS,
      invoicedTons,
      fx,
      estimateILS,
      delta,
      priceDelta,
      ambiguous: !!matched.length && !unique,
      invoiceNumbers: [...new Set(invoices.map((i) => i.h.doc))],
      weightDelta: facts.tons != null && invoicedTons != null ? round(invoicedTons - facts.tons, 6) : null,
    };
  });
  const done = lines.filter((l) => l.complete).length;
  const status = !lines.length ? "לבדיקה" : done === lines.length ? "הושלמה" : done ? "חלקית" : "פתוחה";
  const currency =
    lines[0]?.currency && lines.every((x) => x.currency === lines[0].currency) ? lines[0].currency : null;
  const remaining = lines.filter((x) => !x.complete);
  const invoiceNumbers = [...new Set(invoiceRows.map((x) => x.h.doc))];
  const actualILS = sum(invoiceRows.map((i) => (i.ils ? (i.l.amount ?? null) : null)));
  const estimatedILS = sum(lines.map((x) => x.estimateILS));
  const completeMatch =
    lines.length > 0 &&
    lines.every((x) => x.invoiceNumbers.length && !x.ambiguous) &&
    invoiceRows.every((i) => lines.some((x) => sku(i.l.item) === sku(x.item)));
  return {
    document: h.doc,
    date: h.d,
    supplier: h.name,
    code: h.vendor,
    status,
    lines,
    done,
    pending: remaining.length,
    tons: sum(
      lines.map((x) => x.tons),
      6,
    ),
    remainingTons: sum(
      remaining.map((x) => x.tons),
      6,
    ),
    currency,
    estimate: currency ? sum(lines.map((x) => x.estimated)) : null,
    remainingEstimate: currency ? sum(remaining.map((x) => x.estimated)) : null,
    termsReview: !!h.termsReview,
    invoiceNumbers,
    actualILS,
    completeMatch,
    estimatedILS,
    deltaILS: completeMatch && actualILS != null && estimatedILS != null ? round(actualILS - estimatedILS) : null,
  };
}
export async function paperImports(
  from: string,
  to: string,
  filter: { doc?: number; supplier?: number; search?: string } = {},
) {
  const m = await sourceIndex();
  const all = await sourceBlock<PaperHeader[]>(m, "importOrders");
  const today = israelToday();
  const orders = all.filter(
    (h) =>
      h.d &&
      h.d >= from &&
      h.d <= to &&
      h.d <= today &&
      (!filter.doc || h.doc === filter.doc) &&
      (!filter.supplier || h.vendor === filter.supplier),
  );
  const [details, bills] = await Promise.all([documents(m, "orders", from, to), documents(m, "invoices", from, today)]);
  const results = orders
    .map((h) => {
      const items = details.rows.filter((r) => r.h.yr === h.yr && r.h.doc === h.doc && r.h.vendor === h.vendor);
      // Order numbers can repeat. Do not attribute invoices when the supplier and document are ambiguous.
      const unique = all.filter((x) => h.vendor === x.vendor && h.doc === x.doc).length === 1;
      const matched = unique
        ? bills.rows.filter(
            (r) => billable(r.l) && r.h.vendor === h.vendor && r.h.d! >= h.d! && (r.l.orderNo || r.h.linked) === h.doc,
          )
        : [];
      return paperOrder(h, items, matched);
    })
    .filter(
      (x) =>
        !filter.search ||
        [x.document, x.supplier, ...x.lines.flatMap((l) => [l.item, l.label])]
          .join(" ")
          .toLowerCase()
          .includes(filter.search.toLowerCase()),
    )
    .sort((a, b) => Number(!a.pending) - Number(!b.pending) || b.date!.localeCompare(a.date!));
  const active = results.filter((x) => x.pending);
  const priced = active.filter((x) => x.remainingEstimate != null);
  const currencies = [...new Set(priced.map((x) => x.currency!))];
  return {
    from,
    to,
    synced: m.synced,
    invoicesThrough: today,
    open: active.filter((x) => !x.done).length,
    partial: active.filter((x) => x.done).length,
    completed: results.filter((x) => x.status === "הושלמה").length,
    review: results.filter((x) => x.status === "לבדיקה").length,
    outstandingTons: sum(
      active.map((x) => x.remainingTons),
      5,
    ),
    unpricedOrders: active.length - priced.length,
    pricedOutstanding: currencies.map((currency) => ({
      currency,
      amount: sum(priced.filter((x) => x.currency === currency).map((x) => x.remainingEstimate)),
    })),
    orders: results,
  };
}
