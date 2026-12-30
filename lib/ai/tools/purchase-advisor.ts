import { docLabels, type Kind } from "@/lib/data/purchase-archive";
import { paperImports } from "@/lib/data/paper-imports";
import { importRegister, lookupPurchases, purchasingAlerts, purchaseRange } from "@/lib/data/purchase-advisor";
import { sanitizeToolText } from "@/lib/ai/safety";
import type { AiToolExtension } from "./registry";

// Keep non-direct documents for traceability without offering a second spend total.
export function importEvidence(a: Awaited<ReturnType<typeof importRegister>>) {
  const { invoices, orders, ...facts } = a;
  const direct = invoices.filter((i) => i.direct);
  const linked = invoices.filter((i) => !i.direct);
  return {
    ...facts,
    orderCount: orders.length,
    orders: orders.slice(0, 28),
    directOverseasInvoices: direct.slice(0, 28),
    linkedForReviewCount: linked.length,
    linkedForReviewOnly: linked.slice(0, 28).map(({ document, supplier, code, date, orderNumbers }) => ({
      document,
      supplier,
      code,
      date,
      orderNumbers,
    })),
    truncated: orders.length > 28 || direct.length > 28 || linked.length > 28,
    rule: "Use directInvoices and directGoodsILS for direct overseas material spend. Never total orders or linkedForReviewOnly invoices. Report that group separately as linked documents excluded from direct imports. Do not infer shipment status. estimatedTons is always an estimate. No landed costs without separate get_landed_costs evidence.",
  };
}

export const purchaseAdvisor: AiToolExtension = {
  definition: {
    type: "function",
    name: "get_purchase_advisor",
    description:
      "BINA purchasing agent. Use view orders for הזמנות רכש / הזמנות טובין, requests for בקשות רכש, delivery for תעודות משלוח ספק, credits for זיכויים, returns for החזרות, invoices for specific supplier invoice documents. Use paper_imports for ייבוא נייר, open import orders, paper shipment completion, tonnage, prices from notes, or reconciling an import order against an invoice. Do not set search for generic paper, status or type. For direct overseas invoice totals use import_register (orders explicitly tagged import, supplier invoices linked by vendor and order number, direct overseas invoices). Count orders by order date and invoices by invoice date independently. Direct goods are not landed costs. For notifications, price increases, savings, inventory risks and import overruns use alerts. Dates inclusive YYYY-MM-DD, default YTD. For a specific document without year, pass from 2018-01-01. Use doc for exact number, supplier for numeric code. Never invent a missing unit, arrival, or link.",
    parameters: {
      type: "object",
      properties: {
        view: { type: "string", enum: [...Object.keys(docLabels), "import_register", "paper_imports", "alerts"] },
        from: { type: "string" },
        to: { type: "string" },
        search: { type: "string" },
        supplier: { type: "integer" },
        doc: { type: "integer" },
      },
      required: ["view"],
      additionalProperties: false,
    },
  },
  async run(args, context) {
    if (context?.role !== "admin" && context?.role !== "purchasing") throw Error("FORBIDDEN");
    const view = String(args.view);
    const options = {
      from: typeof args.from === "string" ? args.from : args.doc ? "2018-01-01" : undefined,
      to: typeof args.to === "string" ? args.to : undefined,
      search: String(args.search ?? "")
        .trim()
        .slice(0, 100),
      supplier: args.supplier == null ? undefined : Number(args.supplier),
      doc: args.doc == null ? undefined : Number(args.doc),
    };
    for (const id of [options.supplier, options.doc])
      if (id !== undefined && (!Number.isSafeInteger(id) || id <= 0)) throw Error("INVALID_PURCHASE_FILTER");
    const name = "get_purchase_advisor",
      sources = ["bina_purchasing_archive"];
    if (view === "paper_imports") {
      const range = purchaseRange(options);
      const a = await paperImports(range.from, range.to, options);
      return {
        name,
        sources,
        rowCount: a.orders.length,
        freshness: a.synced,
        data: sanitizeToolText({
          ...a,
          range,
          orderCount: a.orders.length,
          truncated: a.orders.length > 30,
          orders: a.orders
            .slice(0, 30)
            .map((o) => ({
              ...o,
              lines: options.doc || a.orders.length <= 2 ? o.lines.slice(0, 40) : undefined,
              linesTruncated: o.lines.length > 40,
            })),
          rule: "BINA paper only. Exact title ייבוא. Completion solely by Y prefix per SKU. Open orders include partial orders but only remaining, non-Y lines count toward outstandingTons and pricedOutstanding. Always mention unpricedOrders. Invoice is only for cost control, never evidence of completion or shipment. Price per ton from notes. Read GSM, length and width from the final three SKU groups, ignoring family and Y. Never infer them from label. A conflict only flags the description. Sheets × length cm × width cm × GSM / 10^10 = tons, except confirmed ton entries. deltaILS = linked invoice amount minus estimate priced at invoice exchange rates. No separate freight or clearance included. Historical records before 2026 need manual confirmation.",
        }),
      };
    }
    if (view === "import_register") {
      const a = await importRegister(options);
      return {
        name,
        sources,
        rowCount: a.orders.length + a.invoices.length,
        freshness: a.synced,
        data: sanitizeToolText(importEvidence(a)),
      };
    }
    if (view === "alerts") {
      const a = await purchasingAlerts(options);
      return {
        name,
        sources: [...sources, "import_files"],
        rowCount: Object.values(a.counts).reduce((x, y) => x + y, 0),
        freshness: a.synced,
        data: sanitizeToolText({
          ...a,
          rule: "Latest positive net unit price vs previous invoice or another supplier, same SKU description and unit, quantities within 0.8–1.25×, ≤180 days apart, gap ≥5%. Include dates and document numbers. Historical estimate, not an offer. Current stock below configured thresholds is for manual checking only, especially if unmanaged, negative or missing units. Do not recommend ordering unverified quantities. No import files means no basis for an overrun test. Final costs may include estimates.",
        }),
      };
    }
    if (!Object.hasOwn(docLabels, view)) throw Error("INVALID_PURCHASE_VIEW");
    const a = await lookupPurchases(view as Kind, options);
    return {
      name,
      sources,
      rowCount: a.documents,
      freshness: a.synced,
      data: sanitizeToolText({
        ...a,
        rule: "documents count is headers, lines excludes annotations. A null unit means quantity without a known unit, never aggregate. Original price and currency are distinct from the converted amountILS. Unlinked rows excluded from details. Do not infer open or late orders from due dates.",
      }),
    };
  },
};
