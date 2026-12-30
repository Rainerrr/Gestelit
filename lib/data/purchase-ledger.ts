import { billable, documents, findRows, sourceIndex, type Matched } from "./purchase-archive";
import type { ProcurementReport, ProcurementLine, ServerSupplierRow } from "@/lib/procurement/ledger";
import { israelDay } from "@/lib/procurement/ledger";
import { createServiceSupabase } from "@/lib/supabase/client";

// Keep the existing incremental RPC as the authority on which lines matched.
// Join by the actual invoice + line attributes. A missing snapshot must never
// turn a source-unit currency into a currency for a converted line amount.
function key(code: unknown, doc: unknown, date: unknown, item: unknown, name: unknown, qty: unknown, amount: unknown) {
  return JSON.stringify([
    Number(code),
    Number(doc),
    date,
    String(item ?? "").trim(),
    String(name ?? "").trim(),
    qty,
    amount == null ? null : Number(amount).toFixed(4),
  ]);
}
export function projectLine(r: Matched) {
  const { h, l, unit, ils, netPrice } = r;
  return {
    invoice_at: h.d!,
    invoice_no: h.doc,
    supplier_code: h.vendor,
    supplier_name: h.name ?? null,
    item_code: l.item ?? null,
    item_name: l.label ?? null,
    unit,
    quantity: l.qty ?? null,
    unit_price: netPrice == null ? null : Number(netPrice.toFixed(8)),
    line_amount: l.amount ?? null,
    currency: ils ? "ILS" : "UNKNOWN",
    source_price: l.price ?? null,
    source_currency: l.currency ?? null,
    source_rate: l.fx ?? null,
  };
}
export async function normalizedLines<T extends ProcurementLine>(lines: T[], from: string, to: string) {
  if (!lines.length || !createServiceSupabase().storage) return lines;
  const m = await sourceIndex();
  const lookup = new Map<string, Matched>();
  const docs = await documents(m, "invoices", from, to);
  for (const r of docs.rows) {
    const { l, h } = r;
    lookup.set(key(h.vendor, h.doc, h.d, l.item, l.label, l.qty, l.amount), r);
  }
  const dates = new Map<string, string | null>();
  return lines.map((x) => {
    const iso = x.invoice_at ?? "";
    if (!dates.has(iso)) dates.set(iso, israelDay(iso));
    const r = lookup.get(
      key(x.supplier_code, x.invoice_no, dates.get(iso), x.item_code, x.item_name, x.quantity, x.line_amount),
    );
    return r ? { ...x, ...projectLine(r) } : { ...x, unit_price: null, currency: "UNKNOWN" };
  });
}
function groups<T>(rows: T[], by: (x: T) => unknown[]) {
  const map = new Map<string, T[]>();
  for (const r of rows) {
    const k = JSON.stringify(by(r));
    const bucket = map.get(k);
    if (bucket) bucket.push(r);
    else map.set(k, [r]);
  }
  return [...map.values()];
}
const quarter = (d: string) =>
  d.slice(0, 4) + "-" + String(1 + 3 * Math.floor((Number(d.slice(5, 7)) - 1) / 3)).padStart(2, "0") + "-01";
export function summarizeChecked(rows: Matched[], vendors: Map<number, ServerSupplierRow>, days: number) {
  const data = rows.map((r) => ({ ...projectLine(r), yr: r.h.yr }));
  type Line = (typeof data)[number];
  const supplier = (x: Line) => ({
    supplier_code: x.supplier_code,
    supplier_name: x.supplier_name,
    supplier_role: vendors.get(x.supplier_code)?.supplier_role ?? null,
  });
  const item = (x: Line) => ({ item_code: x.item_code, item_name: x.item_name, unit: x.unit, currency: x.currency });
  const part = (x: Line) => Object.values(item(x));
  const stats = (g: Line[]) => ({
    line_count: g.length,
    invoice_count: new Set(g.map((x) => [x.supplier_code, x.yr, x.invoice_no].join("/"))).size,
    line_amount: Number(g.reduce((s, x) => s + (x.line_amount ?? 0), 0).toFixed(6)),
  });
  const qty = (g: Line[]) => (g[0].unit ? g.reduce((s, x) => s + (x.quantity ?? 0), 0) : null);
  const spend = (a: { line_amount: number }, b: { line_amount: number }) => b.line_amount - a.line_amount;
  const suppliers = groups(data, (x) => [x.supplier_code, x.currency])
    .map((g) => ({
      ...supplier(g[0]),
      origin_region: vendors.get(g[0].supplier_code)?.origin_region ?? null,
      currency: g[0].currency,
      ...stats(g),
    }))
    .sort(spend);
  const items = groups(data, part)
    .map((g) => ({
      ...item(g[0]),
      ...stats(g),
      quantity: qty(g),
      supplier_count: new Set(g.map((x) => x.supplier_code)).size,
      last_invoice_date: g[0].invoice_at,
      first_invoice_date: g[g.length - 1].invoice_at,
      unknown_quantity_lines: g.filter((x) => x.quantity == null).length,
      return_lines: g.filter((x) => (x.quantity ?? 0) < 0).length,
      positive: g.reduce((s, x) => s + Math.max(0, x.quantity ?? 0), 0),
    }))
    .sort(spend);
  const itemSuppliers = groups(data, (x) => [...part(x), x.supplier_code])
    .map((g) => ({ ...item(g[0]), ...supplier(g[0]), ...stats(g), quantity: qty(g) }))
    .sort(spend);
  const quarters = groups(data, (x) => [...part(x), x.supplier_code, quarter(x.invoice_at)]).map((g) => {
    const p = g.filter((x) => x.unit && (x.quantity ?? 0) > 0 && (x.unit_price ?? 0) > 0);
    return {
      ...item(g[0]),
      ...supplier(g[0]),
      ...stats(g),
      quarter: quarter(g[0].invoice_at),
      quantity: qty(g),
      min_unit_price: p.length ? Math.min(...p.map((x) => x.unit_price!)) : null,
      max_unit_price: p.length ? Math.max(...p.map((x) => x.unit_price!)) : null,
      weighted_unit_price: p.length
        ? p.reduce((s, x) => s + x.line_amount!, 0) / p.reduce((s, x) => s + x.quantity!, 0)
        : null,
    };
  });
  const forecast = items
    .filter((x) => x.unit)
    .map((x) => ({ ...x, purchased_quantity: x.positive, quarterly_baseline: (x.positive * 91.3125) / days }));
  return {
    suppliers,
    items: items.slice(0, 1000),
    itemsTruncated: items.length > 1000,
    itemSuppliers: itemSuppliers.slice(0, 1500),
    itemSuppliersTruncated: itemSuppliers.length > 1500,
    quarters: quarters.slice(0, 1500),
    quartersTruncated: quarters.length > 1500,
    forecast: forecast.slice(0, 500),
    forecastTruncated: forecast.length > 500,
  };
}

export async function checkedAnalysis(
  report: ProcurementReport,
  from: string,
  to: string,
  search: string,
  code?: number,
) {
  if (!report.sourceRows || !report.suppliers?.length || !createServiceSupabase().storage) return report;
  const m = await sourceIndex();
  const vendors = new Map(report.suppliers.map((s) => [Number(s.supplier_code), s]));
  const d = await documents(m, "invoices", from, to);
  const rows = findRows(
    d.rows.filter((x) => !code || x.h.vendor === code),
    [search],
  ).filter((x) => vendors.has(x.h.vendor) && billable(x.l));
  // Verify the full selection per supplier, including totals, before changing the grouped presentation.
  const counts = new Map<number, { n: number; sum: number }>();
  for (const v of report.suppliers) {
    const k = Number(v.supplier_code);
    const c = counts.get(k) ?? { n: 0, sum: 0 };
    c.n += v.line_count;
    c.sum += Number(v.line_amount);
    counts.set(k, c);
  }
  for (const x of rows) {
    const c = counts.get(x.h.vendor)!;
    c.n--;
    c.sum -= x.l.amount ?? 0;
  }
  if (
    rows.length !== report.sourceRows ||
    Array.from(counts.values()).some((c) => c.n !== 0 || Math.abs(c.sum) > 0.01)
  ) {
    // The live feed advanced before the next read-only archive refresh.
    // Keep counts and source rows, never sum foreign unit currencies as invoice currencies.
    const unknown = { currency: "UNKNOWN", weighted_unit_price: null, min_unit_price: null, max_unit_price: null };
    return {
      ...report,
      coverage: { ...report.coverage, unknownCurrencyLines: report.sourceRows, awaitingReconciliation: true },
      suppliers: report.suppliers.map((x) => ({ ...x, ...unknown })),
      quarters: report.quarters.map((x) => ({ ...x, ...unknown })),
      items: report.items?.map((x) => ({ ...x, ...unknown })),
      itemSuppliers: report.itemSuppliers?.map((x) => ({ ...x, ...unknown })),
    };
  }
  return {
    ...report,
    ...summarizeChecked(rows, vendors, (Date.parse(to) - Date.parse(from)) / 86400000 + 1),
    coverage: {
      ...report.coverage,
      unknownCurrencyLines: rows.filter((x) => !x.ils).length,
      unknownUnitLines: rows.filter((x) => !x.unit).length,
      calculatedSheets: rows.filter((x) => x.unit === "גיליון (מחושב)").length,
      verifiedAt: m.synced,
      source:
        "BINA supplier invoice amounts reconciled against SahSofi. Unit price = Sahacol / Kamut after line discounts. Calculated sheets are estimates.",
    },
  };
}

// The legacy paper RPC mistook fractional, already weight-based quantities for sheets.
// Only revise a group when all its source lines reconcile, including the total and count.
export async function reconcilePaper(report: import("@/lib/paper/summary").PaperAnalysis) {
  if (!report.rows?.some((r) => r.currency !== "ILS") || !createServiceSupabase().storage) return report;
  const m = await sourceIndex();
  const { rows } = await documents(m, "invoices", report.from, report.to);
  let estimated = 0;
  const revised = report.rows.map((row) => {
    if (row.currency === "ILS") return row;
    const match = rows.filter(
      (x) =>
        x.h.vendor === row.supplier_code &&
        x.h.d?.slice(0, 4) === String(row.year) &&
        x.l.currency === row.currency &&
        billable(x.l),
    );
    const total = match.reduce((s, x) => s + (x.l.amount ?? 0), 0);
    if (
      !match.length ||
      match.length !== row.line_count ||
      !match.every((x) => x.ils) ||
      row.amount == null ||
      Math.abs(total - row.amount) > 0.01
    )
      return {
        ...row,
        currency: "UNKNOWN",
        weighted_unit_price: null,
        tons: null,
        priced_tons: null,
        tons_source: null,
      };
    if (!match.every((x) => x.unit === "טון (הערכה)")) return { ...row, currency: "ILS", weighted_unit_price: null };
    const tons = match.reduce((s, x) => s + x.l.qty!, 0);
    estimated += match.length;
    return {
      ...row,
      currency: "ILS",
      unit: "טון (הערכה)",
      unit_missing: false,
      quantity: tons,
      tons,
      priced_tons: tons,
      tons_source: "estimate" as const,
      sheets: null,
      weighted_unit_price: total / tons,
    };
  });
  return {
    ...report,
    rows: revised,
    coverage: {
      ...report.coverage,
      estimatedImportLines: estimated,
      tonsFromSheetsLines: Math.max(0, (report.coverage.tonsFromSheetsLines ?? 0) - estimated),
      unknownCurrencyLines: revised.reduce((s, r) => s + (r.currency === "UNKNOWN" ? r.line_count : 0), 0),
    },
  };
}
