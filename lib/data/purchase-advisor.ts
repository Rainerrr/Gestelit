import {
  sourceIndex,
  sourceBlock,
  documents,
  findRows,
  billable,
  docLabels,
  type Kind,
  type Matched,
  type Header,
} from "./purchase-archive";
import { fetchSupplierRoles } from "./supplier-roles";
import { resolveProcurementRange } from "@/lib/procurement/range";
import { isIsoDate } from "@/lib/sales/dates";
import { matchesHebrew } from "@/lib/search/hebrew";
import { fetchLandedCosts } from "./landed-cost";
export type AdvisorOptions = { from?: string; to?: string; search?: string; supplier?: number; doc?: number };
export function purchaseRange(input: AdvisorOptions) {
  const r = resolveProcurementRange(input);
  if (
    !isIsoDate(r.from) ||
    !isIsoDate(r.to) ||
    r.from > r.to ||
    Date.parse(r.to) - Date.parse(r.from) > 3660 * 86400000
  )
    throw Error("INVALID_DATE_RANGE");
  return r;
}
const money = (n: number) => Number(n.toFixed(2));
const include = (x: Header, o: AdvisorOptions) =>
  (!o.supplier || x.vendor === o.supplier) && (!o.doc || x.doc === o.doc);
function itemRows(rows: Matched[], o: AdvisorOptions) {
  return findRows(
    rows.filter((x) => include(x.h, o)),
    [o.search ?? ""],
  ).filter((x) => billable(x.l));
}
export async function lookupPurchases(kind: Kind, o: AdvisorOptions) {
  const range = purchaseRange(o);
  const m = await sourceIndex();
  const b = await documents(m, kind, range.from, range.to);
  const rows = itemRows(b.rows, o);
  const present = new Set(rows.map((r) => r.h));
  const headers = b.headers.filter((x) => include(x, o) && (!o.search || present.has(x)));
  const details = rows
    .slice(0, 35)
    .map(({ h, l, unit, ils, netPrice }) => ({
      document: h.doc,
      date: h.d,
      year: h.yr,
      supplier: h.name,
      supplierCode: h.vendor,
      linked: h.linked || null,
      due: h.due,
      item: l.item,
      description: l.label?.slice(0, 110),
      quantity: l.qty,
      unit,
      record: l.id,
      sourcePrice: l.price,
      sourceCurrency: l.currency || null,
      rate: l.fx || null,
      amountILS: ils ? l.amount : null,
      priceILS: netPrice,
    }));
  const singleInvoice = kind === "invoices" && headers.length === 1 && rows.length > 0 && !o.search;
  return {
    documentSubtotalILS: singleInvoice && rows.every((r) => r.ils) ? headers[0].total : null,
    estimatedTons: singleInvoice && rows.every((r) => r.unit === "טון (הערכה)")
      ? Number(rows.reduce((sum, r) => sum + r.l.qty!, 0).toFixed(5))
      : null,
    kind,
    label: docLabels[kind],
    range,
    synced: m.synced,
    documents: headers.length,
    lines: rows.length,
    unlinkedInReadPartitions: b.unlinked,
    latestDate: headers.reduce((d, h) => (h.d! > d ? h.d! : d), ""),
    truncated: rows.length > details.length,
    details,
  };
}

export async function importRegister(o: AdvisorOptions) {
  const range = purchaseRange(o);
  const m = await sourceIndex();
  const [all, b, roles] = await Promise.all([
    sourceBlock<Header[]>(m, "importOrders"),
    documents(m, "invoices", range.from, range.to),
    fetchSupplierRoles(),
  ]);
  const foreign = new Set(
    roles.filter((r) => r.origin_region === "import" && r.role === "raw_material").map((r) => r.supplier_code),
  );
  const match = (h: Header) =>
    include(h, o) && (!o.search || matchesHebrew([h.name, h.doc, h.vendor].join(" "), o.search));
  const orders = all
    .filter((h) => h.d && h.d >= range.from && h.d <= range.to && match(h))
    .sort((a, b) => b.d!.localeCompare(a.d!));
  const link = new Set(all.map((h) => [h.vendor, h.doc].join("/")));
  const group = new Map<Header, Matched[]>();
  for (const r of b.rows) {
    if (!billable(r.l) || !match(r.h)) continue;
    const xs = group.get(r.h) ?? [];
    xs.push(r);
    group.set(r.h, xs);
  }
  const invoices = [];
  for (const [h, rows] of group) {
    const orderNumbers = [
      ...new Set(
        [h.linked, ...rows.map((x) => x.l.orderNo)].filter(
          (x): x is number => !!x && link.has([h.vendor, x].join("/")),
        ),
      ),
    ];
    if (!orderNumbers.length && !foreign.has(h.vendor)) continue;
    const direct = foreign.has(h.vendor);
    const tons = rows.every((r) => r.unit === "טון (הערכה)")
      ? Number(rows.reduce((s, r) => s + r.l.qty!, 0).toFixed(5))
      : null;
    invoices.push({
      document: h.doc,
      supplier: h.name,
      code: h.vendor,
      date: h.d,
      orderNumbers,
      direct,
      goodsILS: rows.every((r) => r.ils) ? h.total : null,
      estimatedTons: tons,
    });
  }
  const direct = invoices.filter((i) => i.direct && i.goodsILS != null);
  return {
    range,
    synced: m.synced,
    allTimeTagged: all.length,
    sourceFiles: m.stats.imports[0],
    sourceShipping: m.stats.freight[1],
    sourceCostLines: m.stats.costs[1],
    orders: orders.map((h) => ({ document: h.doc, date: h.d, supplier: h.name, code: h.vendor })),
    invoices,
    directInvoices: direct.length,
    directGoodsILS: direct.length ? money(direct.reduce((s, x) => s + x.goodsILS!, 0)) : null,
    excluded: invoices.filter((i) => i.goodsILS == null).length,
  };
}
type Stock = {
  id: string;
  label: string;
  stock?: number;
  unit?: string;
  managed?: number;
  minimum?: number;
  ordered?: number;
  lastBuy?: string;
};
export function priceSignals(rows: Matched[]) {
  const buckets = new Map<string, Matched[]>();
  for (const r of rows) {
    if (
      !r.unit ||
      !r.ils ||
      !r.netPrice ||
      r.netPrice <= 0 ||
      !(r.l.qty! > 0) ||
      !r.l.item ||
      r.l.item === "_" ||
      !r.l.label
    )
      continue;
    const key = JSON.stringify([r.l.item, r.l.label.replace(/\s+/g, " "), r.unit]);
    const bucket = buckets.get(key) ?? [];
    bucket.push(r);
    buckets.set(key, bucket);
  }
  const rises = [],
    savings = [];
  for (const group of buckets.values()) {
    const byVendor = new Map<number, Matched>();
    for (const r of group) if (!byVendor.has(r.h.vendor)) byVendor.set(r.h.vendor, r);
    for (const r of byVendor.values()) {
      const similar = (x: Matched) =>
        x.l.qty! >= r.l.qty! * 0.8 &&
        x.l.qty! <= r.l.qty! * 1.25 &&
        Math.abs(Date.parse(r.h.d!) - Date.parse(x.h.d!)) <= 180 * 86400000;
      const prior = group.find(
        (x) => x.h.vendor === r.h.vendor && x.h.d! < r.h.d! && x.h.doc !== r.h.doc && similar(x),
      );
      const best = [...byVendor.values()]
        .filter((x) => x.h.vendor !== r.h.vendor && similar(x))
        .sort((a, b) => a.netPrice! - b.netPrice!)[0];
      const fact = {
        item: r.l.item,
        label: r.l.label!,
        supplier: r.h.name,
        invoice: r.h.doc,
        date: r.h.d,
        quantity: r.l.qty!,
        unit: r.unit,
        unitILS: Number(r.netPrice!.toFixed(6)),
      };
      if (prior && r.netPrice! >= prior.netPrice! * 1.05)
        rises.push({
          ...fact,
          priorDate: prior.h.d,
          priorInvoice: prior.h.doc,
          priorPriceILS: Number(prior.netPrice!.toFixed(6)),
          risePercent: money((r.netPrice! / prior.netPrice! - 1) * 100),
        });
      if (best && r.netPrice! >= best.netPrice! * 1.05)
        savings.push({
          ...fact,
          alternative: best.h.name,
          otherInvoice: best.h.doc,
          otherDate: best.h.d,
          otherPriceILS: Number(best.netPrice!.toFixed(6)),
          potentialILS: money((r.netPrice! - best.netPrice!) * r.l.qty!),
        });
    }
  }
  return {
    rises: rises.sort((a, b) => b.risePercent - a.risePercent),
    savings: savings.sort((a, b) => b.potentialILS - a.potentialILS),
  };
}
export async function purchasingAlerts(o: AdvisorOptions) {
  const range = purchaseRange(o);
  const m = await sourceIndex();
  const [b, stock, landed] = await Promise.all([
    documents(m, "invoices", range.from, range.to),
    sourceBlock<Stock[]>(m, "stock"),
    fetchLandedCosts({ search: o.search ?? "" }),
  ]);
  const rows = itemRows(b.rows, o);
  const { rises, savings } = priceSignals(rows);
  const recent = new Map<string, Matched>();
  for (const r of rows) if (r.l.item && !recent.has(r.l.item)) recent.set(r.l.item, r);
  const lowStock = stock
    .filter(
      (x) =>
        x.minimum! > 0 &&
        x.stock != null &&
        x.stock < x.minimum! &&
        (!o.search || matchesHebrew(x.id + " " + x.label, o.search)) &&
        (!(o.supplier || o.doc) || recent.has(x.id)),
    )
    .map((x) => {
      const r = recent.get(x.id);
      return {
        item: x.id,
        label: x.label,
        stock: x.stock,
        threshold: x.minimum,
        unit: x.unit || null,
        ordered: x.ordered,
        managed: !!x.managed,
        latestInvoice: r?.h.doc,
        lastPurchase: r?.h.d,
        supplier: r?.h.name,
      };
    });
  const overruns = landed.files.flatMap((f) => {
    const est = (f.estimated as { total_ils?: number })?.total_ils;
    const actual = (f.final as { total_ils?: number })?.total_ils;
    if (
      f.status !== "final" ||
      !est ||
      !actual ||
      actual <= est ||
      !f.order_date ||
      String(f.order_date) < range.from ||
      String(f.order_date) > range.to ||
      o.doc ||
      (o.supplier && Number(f.supplier_code) !== o.supplier)
    )
      return [];
    return [{ reference: String(f.reference), estimated: est, final: actual, excess: money(actual - est) }];
  });
  return {
    range,
    synced: m.synced,
    counts: { rises: rises.length, savings: savings.length, stock: lowStock.length, overruns: overruns.length },
    rises: rises.slice(0, 10),
    savings: savings.slice(0, 10),
    lowStock: lowStock.slice(0, 15),
    overruns: overruns.slice(0, 10),
    importFiles: landed.files.length,
    truncatedImports: landed.truncated,
  };
}
