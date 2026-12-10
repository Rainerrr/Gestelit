import type { AiToolExtension } from "@/lib/ai/tools/registry";
import { fetchProcurementDataCheck } from "@/lib/data/operations";
import { sanitizeToolText } from "@/lib/ai/safety";

/** Hebrew grain labels shared by every procurement tool and the prompt. */
export const PROCUREMENT_GRAIN_LABELS = {
  supplier_invoice_line: "חשבונית ספק",
  purchase_request: "בקשת רכש",
  purchase_request_line: "בקשת רכש",
  goods_receipt: "תעודת קליטה",
  goods_receipt_header: "תעודת קליטה",
  goods_receipt_line: "תעודת קליטה (שורות)",
  purchase_order_line: "הזמנת רכש",
} as const;

export const procurementDataCheckTool: AiToolExtension = {
  definition: {
    type: "function",
    name: "get_procurement_data_check",
    description: "Deterministic procurement data check (בדיקת נתוני רכש). Per grain (חשבונית ספק = supplier invoice lines, בקשת רכש = purchase-request lines, תעודת קליטה = goods-receipt headers, receipt lines, supplier rows, הזמנת רכש = purchase orders) it returns rows, business-date range, missing unit/quantity/supplier/date/currency counts and %, latest sync, and whether the source is only a recent-window sample. status not_mapped means the BINA column is not identified yet, not_on_grain means the grain has no such field, not_synced means no data at all (purchase orders). Use it to state data gaps WITH NUMBERS, especially before or instead of answering quantity questions. Grains are never summed together. Default range is the procurement default (year to date: 1 January of the current year to today); always state the range returned in range.label.",
    parameters: { type: "object", properties: { from: { type: "string", description: "YYYY-MM-DD" }, to: { type: "string", description: "YYYY-MM-DD" }, search: { type: "string", description: "Single literal substring (item or supplier)" } }, additionalProperties: false },
  },
  async run(args) {
    const text = (key: string) => (typeof args[key] === "string" ? (args[key] as string) : undefined);
    const data = await fetchProcurementDataCheck({ from: text("from"), to: text("to"), search: text("search") });
    const latest = data.grains.reduce<string | null>((max, grain) => (grain.latestSync && (!max || grain.latestSync > max) ? grain.latestSync : max), null);
    return {
      name: "get_procurement_data_check",
      data: sanitizeToolText(data),
      rowCount: data.grains.reduce((sum, grain) => sum + (grain.rows ?? 0), 0),
      sources: ["procurement_data_check"],
      citations: data.grains.map((grain) => ({
        source_view: "procurement_data_check",
        grain: grain.grain,
        key: grain.grain,
        label: `${grain.grainLabel}: ${grain.rows ?? "לא מסונכרן"} שורות`,
        synced_at: grain.latestSync,
        confidence: grain.status === "synced" ? "exact" as const : "missing_data" as const,
        fields_used: ["rows", "missing", "firstDate", "lastDate", "recentWindowSample"],
      })),
      freshness: latest,
    };
  },
};

export const procurementAiTools: AiToolExtension[] = [procurementDataCheckTool];
