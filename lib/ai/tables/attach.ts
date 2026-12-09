import type { AiToolResult } from "@/lib/ai/tools/bina-tools";
import { saveTableExport } from "@/lib/ai/tables/store";
import { buildTable, genericSpec, shouldAttach, tableArtifact, tableSummaryForModel } from "@/lib/ai/tables/registry";

/**
 * The §4.6 hook: a tool result whose rows map to a table kind becomes a table for the browser. The closed spec
 * { kind, tool, args } is saved for the owner (the download re-runs it); rows never pass through model text.
 * Large lists are replaced, for the model only, by counts + totals + a short sample. A failure to save never
 * breaks the answer: the tool result goes back unchanged.
 */
export async function attachTable(
  name: string,
  args: Record<string, unknown>,
  result: AiToolResult,
  context: { identity: string; tableIntent: boolean },
): Promise<AiToolResult> {
  if (!result.rowCount) return result;
  const table = buildTable(name, args, result.data);
  if (!shouldAttach(table, context.tableIntent) || !table) return result;
  try {
    const saved = await saveTableExport({ ownerUserId: context.identity, kind: "purchase_table", spec: genericSpec(table.kind, name, args) });
    const data = result.data as Record<string, unknown> | unknown[];
    const truncated = !Array.isArray(data) && Boolean(data && (data.truncated === true || data.detailTruncated === true || data.filesTruncated === true));
    const artifact = tableArtifact(table, saved, { truncated });
    const summary = tableSummaryForModel(table, artifact);
    // Keep the range evidence (procurement guards read data.range) and small results as they were.
    const range = !Array.isArray(data) && data && typeof data === "object" ? (data as { range?: unknown }).range : undefined;
    const modelData = table.rows.length > 30
      ? { ...summary, ...(range ? { range } : {}) }
      : Array.isArray(data) ? { rows: data, table: summary.table } : { ...data, table: summary.table };
    return { ...result, data: modelData, table: artifact };
  } catch {
    return result;
  }
}
