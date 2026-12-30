import type { ProcurementCheckGrain, ProcurementCheckMeasure } from "./operations";
import { billable, docLabels, documents, findRows, sourceIndex, type Kind } from "./purchase-archive";

const sources = {
  invoices: "HeshSapak",
  orders: "Tovin",
  requests: "Bakasha",
  delivery: "TMSapak",
  returns: "HakzaraSapak",
  credits: "ZikSapak",
} as const;
const grains = {
  invoices: "supplier_invoice_line",
  orders: "purchase_order_line",
  requests: "purchase_request_line",
  delivery: "supplier_delivery_line",
  returns: "supplier_return_line",
  credits: "supplier_credit_line",
};
export async function sourceQuality(from: string, to: string, search: string) {
  const meta = await sourceIndex();
  const result: ProcurementCheckGrain[] = [];
  for (const k of Object.keys(sources) as Array<keyof typeof sources>) {
    const b = await documents(meta, k, from, to);
    const rows = findRows(b.rows, [search]).filter((x) => billable(x.l));
    const total = rows.length;
    const measure = (missing: number): ProcurementCheckMeasure => ({
      status: "measured",
      missing,
      total,
      pct: total ? (missing / total) * 100 : null,
    });
    result.push({
      grain: grains[k],
      grainLabel: docLabels[k as Kind],
      sourceTables: [sources[k] + "Rashi", sources[k] + "Nigrar"],
      status: "synced",
      rows: total,
      undatedRows: null,
      dateFilterApplied: true,
      searchApplied: "item_code_name_supplier",
      firstDate: rows.at(-1)?.h.d ?? null,
      lastDate: rows[0]?.h.d ?? null,
      latestSync: meta.synced,
      recentWindowSample: false,
      knownGap: b.unlinked ? `במחיצות שנקראו יש ${b.unlinked} שורות ללא שיוך חד־משמעי. הן מחוץ לדוח.` : null,
      missing: {
        unit: measure(rows.filter((x) => !x.unit).length),
        quantity: measure(rows.filter((x) => x.l.qty == null).length),
        date: measure(0),
        supplier: measure(rows.filter((x) => !x.h.vendor).length),
        currency: measure(
          rows.filter((x) => (k === "invoices" ? !x.ils : !x.l.currency || x.l.currency === "0")).length,
        ),
      },
    });
  }
  return result;
}
