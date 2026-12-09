import type { AiToolExtension } from "@/lib/ai/tools/registry";
import {
  PURCHASE_COLUMN_LABELS,
  PURCHASE_TABLE_ROW_LIMIT,
  purchaseTableArtifact,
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
export const purchaseTableTool: AiToolExtension = {
  definition: {
    type: "function",
    name: "build_purchase_table",
    description: [
      "Build a downloadable table (Excel) of SUPPLIER INVOICE LINES (grain חשבונית ספק): one row per invoice line with supplier, invoice date and number, item, quantity, unit, price, amount and currency.",
      "Use it when the user asks for a list, table, report or Excel of purchases (e.g. כל הרכש של למינציה מינואר, טבלה לפי מק״טים וגדלים, צריכה שנתית לפי משפחה).",
      "preset lamination = lamination film lines; paper = print paper (lamination, film and non-print paper excluded, like the paper screen); custom = your search_terms.",
      "search_terms (OR, Hebrew-tolerant) replace the preset's own terms when given. Dates YYYY-MM-DD; without dates the procurement default range applies (stated in range.label and range.note).",
      `columns: choose from ${PURCHASE_COLUMN_LABELS.join(", ")}. משפחה, גימור (מט / מבריק / משי / soft touch) and גודל/עובי are derived from the item description, not BINA fields.`,
      "group_by family_year adds a second sheet with annual consumption by family × finish × size × year, kept separate per unit and currency.",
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
        group_by: { type: "string", enum: ["family_year"] },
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
    const result = await runPurchaseTable(spec, context.signal);
    const saved = await saveTableExport({ ownerUserId: context.identity, kind: "purchase_table", spec: spec as unknown as Record<string, unknown> });
    const artifact = purchaseTableArtifact(result, saved);
    return {
      name: "build_purchase_table",
      data: sanitizeToolText({ ...purchaseTableSummary(result), table: { id: artifact.id, title: artifact.title, shownToUser: true } }),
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
    };
  },
};
