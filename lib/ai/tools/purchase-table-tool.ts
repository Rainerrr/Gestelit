import type { AiToolExtension } from "@/lib/ai/tools/registry";
import {
  PURCHASE_COLUMN_LABELS,
  PURCHASE_GROUP_BY,
  PURCHASE_TABLE_ROW_LIMIT,
  purchaseTableArtifact,
  purchaseTableChartRows,
  purchaseTableSummary,
  runPurchaseTable,
  validatePurchaseTableArgs,
} from "@/lib/ai/tables/purchase-table";
import { saveTableExport } from "@/lib/ai/tables/store";
import { sanitizeToolText } from "@/lib/ai/safety";

/**
 * build_purchase_table (B5). Registered in registry.ts; allowed for purchasing
 * through PURCHASING_AI_TOOLS. The model gets a summary only (counts, totals
 * per unit and per currency, truncated); the rows go to the browser as a table
 * artifact and to Excel through /api/admin/ai/tables/[id], which re-runs the spec.
 */
const normName = (value: string | null | undefined) =>
  String(value ?? "").replace(/\([^)]*\)/g, " ").replace(/["'׳״]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

/** The one supplier whose name the search terms spell (the whole terms, or one term), with the terms left over. */
export function supplierNamedByTerms(terms: string[], lines: Array<{ supplier_code?: number | string | null; supplier_name?: string | null }>) {
  if (!terms.length) return null;
  const targets = [...new Set([terms.join(" "), ...terms].map(normName).filter((target) => target.length >= 3))];
  const matches = new Map<string, string>();
  for (const line of lines) {
    if (line.supplier_code === null || line.supplier_code === undefined || line.supplier_code === "") continue;
    const name = normName(line.supplier_name);
    if (name && targets.some((target) => name === target || (target.includes(" ") && name.startsWith(target)))) matches.set(String(line.supplier_code), name);
  }
  if (matches.size !== 1) return null;
  const [[code, name]] = [...matches.entries()];
  if (!/^\d{1,12}$/.test(code)) return null;
  // Words of the supplier's own name are not item filters.
  const rest = terms.filter((term) => { const value = normName(term); return value && !name.includes(value); });
  return { code, rest };
}

export const purchaseTableTool: AiToolExtension = {
  definition: {
    type: "function",
    name: "build_purchase_table",
    description: [
      "Build a downloadable table (Excel) of SUPPLIER INVOICE LINES (grain חשבונית ספק): one row per invoice line with supplier, invoice date and number, item, quantity, unit, price, amount and currency.",
      "Use it when the user asks for a list, table, report or Excel of purchases (e.g. כל הרכש של למינציה מינואר, טבלה לפי מק״טים וגדלים, צריכה שנתית לפי משפחה).",
      "preset lamination = lamination items only (decided by the item description, so a lamination SUPPLIER's cardboard is excluded); paper = print paper (lamination, film and non-print paper excluded, like the paper screen); custom = your search_terms (lines found only through the supplier's name are marked התאמה לפי ספק).",
      "A question about ONE SUPPLIER (כמה שילמנו ל…, מה קנינו מ…): pass supplier_code and no search_terms; with only the name, pass the whole supplier name as ONE term, never its separate words (נייר alone matches every paper item from every supplier).",
      "search_terms (OR, Hebrew-tolerant) replace the preset's own terms when given. Dates YYYY-MM-DD; without dates the procurement default range applies (stated in range.label and range.note).",
      `columns: choose from ${PURCHASE_COLUMN_LABELS.join(", ")}. The defaults already include invoice number, item, unit price and amount. משפחה, גימור (מט / מבריק / משי / soft touch), רוחב/מידה, עובי (מיקרון) and משקל (גרם) are derived from the item description, not BINA fields.`,
      "group_by: item | supplier | item_size_supplier | quarter (amounts, weighted average and latest unit price per group) or family_year (annual consumption by family × finish × size × year); every file also has a סיכום לפי ספק sheet with weighted average and latest price. Groups never mix units or currencies.",
      `At most ${PURCHASE_TABLE_ROW_LIMIT} lines; truncated says when more exist.`,
      "The result is a summary only: you never see the rows. The user sees a preview table and an Excel button under your answer, so do not list rows; describe what the table contains and the totals per unit and currency.",
    ].join(" "),
    parameters: {
      type: "object",
      properties: {
        preset: { type: "string", enum: ["lamination", "paper", "custom"] },
        columns: { type: "array", items: { type: "string", enum: PURCHASE_COLUMN_LABELS }, maxItems: PURCHASE_COLUMN_LABELS.length },
        date_from: { type: "string", description: "YYYY-MM-DD" },
        date_to: { type: "string", description: "YYYY-MM-DD" },
        search_terms: { type: "array", items: { type: "string" }, maxItems: 8, description: "Item or supplier words, OR-matched" },
        supplier_code: { type: "string", description: "Optional numeric BINA supplier code" },
        group_by: { type: "string", enum: [...PURCHASE_GROUP_BY] },
      },
      required: ["preset"],
      additionalProperties: false,
    },
  },
  async run(args, context) {
    if (!context?.identity) throw new Error("AI_TABLE_OWNER_REQUIRED");
    let spec;
    try {
      spec = validatePurchaseTableArgs(args);
    } catch (error) {
      // A plan error goes back to the model with the allowed values, so it can correct itself once.
      const hint = (error as { hint?: string }).hint;
      return { name: "build_purchase_table", data: { error: "AI_TABLE_SPEC_INVALID", hint: hint ?? "invalid spec" }, rowCount: 0, sources: [] };
    }
    let result = await runPurchaseTable(spec, context.signal);
    // A supplier asked about by name ("כמה שילמנו לגטר נייר") must not become an item search on its words: when the
    // terms spell exactly one supplier's name, the table is that supplier's lines (supplier_code), and only the terms
    // that are not part of that name still filter the items (round-4 review: a "נייר" table from every supplier).
    const bySupplierName = spec.preset === "custom" && !spec.supplier_code ? supplierNamedByTerms(spec.search_terms, result.lines) : null;
    if (bySupplierName) {
      try {
        const narrowed = validatePurchaseTableArgs({ ...args, supplier_code: bySupplierName.code, search_terms: bySupplierName.rest.length ? bySupplierName.rest : undefined });
        spec = narrowed;
        result = await runPurchaseTable(spec, context.signal);
      } catch {
        // Keep the first table: the narrowed spec was not valid.
      }
    }
    const saved = await saveTableExport({ ownerUserId: context.identity, kind: "purchase_table", spec: spec as unknown as Record<string, unknown> });
    const artifact = purchaseTableArtifact(result, saved);
    return {
      name: "build_purchase_table",
      data: sanitizeToolText({ ...purchaseTableSummary(result), table: { id: artifact.id, title: artifact.title, shownToUser: true, columns: artifact.columns.map((column) => column.label) } }),
      rowCount: result.lines.length,
      sources: ["mart_procurement_invoice_lines"],
      citations: [{
        source_view: "mart_procurement_invoice_lines",
        grain: "supplier_invoice_line",
        key: artifact.id,
        label: `${artifact.title}: ${result.lines.length} שורות${result.truncated ? ` מתוך ${result.totalMatches}` : ""}`,
        synced_at: null,
        confidence: result.truncated ? "inferred" : "exact",
        fields_used: spec.columns,
      }],
      freshness: null,
      table: artifact,
      chartRows: purchaseTableChartRows(result),
    };
  },
};
