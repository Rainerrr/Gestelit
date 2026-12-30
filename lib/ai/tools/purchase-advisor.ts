import { docLabels, type Kind } from "@/lib/data/purchase-archive";
import { importRegister, lookupPurchases, purchasingAlerts } from "@/lib/data/purchase-advisor";
import { sanitizeToolText } from "@/lib/ai/safety";
import type { AiToolExtension } from "./registry";

export const purchaseAdvisor: AiToolExtension = {
  definition: {
    type: "function",
    name: "get_purchase_advisor",
    description:
      "BINA purchasing agent. Use view orders for הזמנות רכש / הזמנות טובין, requests for בקשות רכש, delivery for תעודות משלוח ספק, credits for זיכויים, returns for החזרות, invoices for specific supplier invoice documents. For יבוא use import_register (orders explicitly tagged import, supplier invoices linked by vendor and order number, direct overseas invoices). Count orders by order date and invoices by invoice date independently. Direct goods are not landed costs. For notifications, price increases, savings, inventory risks and import overruns use alerts. Dates inclusive YYYY-MM-DD, default YTD. For a specific document without year, pass from 2018-01-01. Use doc for exact number, supplier for numeric code. Never invent a missing unit, arrival, or link.",
    parameters: {
      type: "object",
      properties: {
        view: { type: "string", enum: [...Object.keys(docLabels), "import_register", "alerts"] },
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
    if (view === "import_register") {
      const a = await importRegister(options);
      return {
        name,
        sources,
        rowCount: a.orders.length + a.invoices.length,
        freshness: a.synced,
        data: sanitizeToolText({
          ...a,
          orderCount: a.orders.length,
          invoiceCount: a.invoices.length,
          orders: a.orders.slice(0, 28),
          invoices: a.invoices.slice(0, 28),
          truncated: a.orders.length > 28 || a.invoices.length > 28,
          rule: "Never add orders to invoices. Direct invoices from foreign material suppliers are a subset. Linked domestic invoices are subject to review. goodsILS = invoice subtotal only. estimatedTons inferred, never confirmed. No shipped/arrived status inferred. For separate manually entered landed costs call get_landed_costs.",
        }),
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
