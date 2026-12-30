import type { AiToolResult } from "@/lib/ai/tools/bina-tools";
import { sanitizeToolText } from "@/lib/ai/safety";
import { fetchLandedCosts } from "@/lib/data/landed-cost";
import { fetchPaperAnalysis, paperRangeEvidence, summarizePaper } from "@/lib/data/paper-analysis";

// Read-only purchasing tools for landed cost (plan 3.3) and the paper screen (plan 1.7).
// Registered through lib/ai/tools/registry.ts; allowed for purchasing via PURCHASING_AI_TOOLS.
export const procurementExtraToolDefinitions = [
  {
    type: "function" as const,
    name: "get_landed_costs",
    description:
      "Read import files (תיקי ייבוא) with landed cost in ILS: goods + port release (default % of goods unless the file has an actual amount or its own %) + freight (default amount per started 25 t unless the file has an actual amount) + customs, broker, insurance and other manual lines. Refundable deposits are EXCLUDED from cost and reported separately. Each line is converted to ILS at its own FX rate. estimated (entered at order time) and final (actual amounts; missing final components carry the estimate, labelled by source) are separate columns; never mix them. A null total or per-ton means a missing FX rate or tonnage: say so, never treat it as 0. defaults_applied shows which dated default was used. Data is entered by the purchasing team in Gestelit, not synced from BINA or Hashavshevet. Read-only: you cannot create or edit files; tell the user to use the תיקי ייבוא tab.",
    parameters: {
      type: "object",
      properties: {
        search: { type: "string", description: "Optional literal text in file reference, supplier, PO number, port or paper type" },
      },
      additionalProperties: false,
    },
  },
  {
    type: "function" as const,
    name: "get_paper_analysis",
    description:
      "Read paper purchases from supplier-invoice lines per paper type x calendar year x supplier x unit x currency: amounts, quantity and weighted unit price only where the line has a unit; tons from ton/kg units or, for paper bought in sheets (BINA stores no unit on these lines), from sheet count × sheet size × grammage (each row's tons_source says which: 'unit' | 'sheets' | 'suspect' | null; 'suspect' = a line with a positive amount whose implied price is outside ₪1,000-50,000 per ton, so its amount counts but its tons are set aside for review: coverage.tonsSuspectLines; a line with tons and amount 0 or none keeps its tons but is left out of price per ton: priced_tons, coverage.tonsNoPriceLines); and a per-type yearly summary with price per ton where tons are known. When tons_source is estimate, say משקל מוערך לפי שורות החשבונית, not measured. When tons come from sheets, say they are computed (טון מחושב מגודל גיליון × משקל × כמות גיליונות). An empty BINA currency is counted as ILS (coverage.currencyAssumedLines): say so when quoting ₪. Default range (the paper exception to the year-to-date procurement default): 1 January four years back to today in Israel; ALWAYS open the answer with range.label and say when it is a default (range.note). Grain: supplier invoice lines (חשבונית ספק), never orders. Paper classification is a first guess by item name pattern awaiting the purchasing manager's confirmation: say so when relevant (coverage.unconfirmedLines). Never sum currencies. A line without a unit is labelled יחידה חסרה; never report its quantity as 0. Import vs local, landed cost, consumption and lead time are NOT in this data yet. paper_type must be one of paperTypes (e.g. כרומו מט).",
    parameters: {
      type: "object",
      properties: {
        from: { type: "string", description: "YYYY-MM-DD" },
        to: { type: "string", description: "YYYY-MM-DD" },
        paper_type: { type: "string" },
      },
      additionalProperties: false,
    },
  },
];

const PROCUREMENT_EXTRA_TOOLS = new Set(procurementExtraToolDefinitions.map((t) => t.name));
export const isProcurementExtraTool = (name: string) => PROCUREMENT_EXTRA_TOOLS.has(name);

const str = (args: Record<string, unknown>, key: string) =>
  typeof args[key] === "string" ? (args[key] as string) : undefined;

export async function runProcurementExtraTool(name: string, args: Record<string, unknown>): Promise<AiToolResult> {
  if (name === "get_landed_costs") {
    const data = await fetchLandedCosts({ search: str(args, "search") ?? "" });
    const files = data.files.slice(0, 30);
    return {
      name,
      data: sanitizeToolText({
        files,
        filesTruncated: data.truncated || data.files.length > 30,
        defaults: data.defaults,
        formula: data.formula,
        units: "ILS; per_ton_ils = total_ils / total_tons",
        // R7: the table shows "—" in the final columns of a file still at הערכה; the answer must agree with it.
        statusNote: "A file with status estimated has no actual amounts yet: its final block only repeats the estimate and the table shows — there. Quote such a file's per-ton cost as הערכה, never as סופי or final cost; compare files as 'X סופי מול Y בהערכה'.",
      }),
      rowCount: files.length,
      sources: ["import_files", "import_cost_lines", "landed_cost_defaults"],
      citations: files.map((f) => ({
        source_view: "import_files",
        grain: "import_file",
        key: String(f.id),
        label: `תיק ייבוא ${String(f.reference)}`,
        synced_at: typeof f.updated_at === "string" ? f.updated_at : null,
        confidence: "exact" as const,
        fields_used: ["estimated", "final", "deposits_excluded_ils", "total_tons"],
      })),
      freshness: null,
    };
  }
  if (name === "get_paper_analysis") {
    const data = await fetchPaperAnalysis({ from: str(args, "from"), to: str(args, "to"), paperType: str(args, "paper_type") });
    const rows = data.rows.slice(0, 80);
    return {
      name,
      data: sanitizeToolText({
        // Read by the range guard (lib/ai/procurement-answer-guards.ts): label + default note.
        range: paperRangeEvidence({ from: str(args, "from"), to: str(args, "to") }, { from: data.from, to: data.to }),
        paperType: data.paperTypeFilter || null,
        grainLabel: "חשבונית ספק",
        summary: summarizePaper(data.rows, data),
        supplierRows: rows,
        supplierRowsTruncated: data.rowsTruncated || data.rows.length > 80,
        paperTypes: data.paperTypes,
        coverage: data.coverage,
        notInData: "import vs local, landed cost per ton, consumption and lead time",
      }),
      rowCount: data.coverage.paperLines,
      sources: ["mart_procurement_invoice_lines", "paper_item_catalog"],
      freshness: data.latestSync,
    };
  }
  throw new Error(`UNKNOWN_AI_TOOL: ${name}`);
}
