import type { AiToolResult } from "@/lib/ai/tools/bina-tools";
import { saveTableExport } from "@/lib/ai/tables/store";
import { buildTable, compareWeeks, genericSpec, mergeBuilt, shouldAttach, tableArtifact, tableSummaryForModel, type BuiltTable } from "@/lib/ai/tables/registry";
import type { AiTableArtifact } from "@/lib/ai/tables/types";
import { tableFilename } from "@/lib/ai/tables/filename";
import { rangeText } from "@/lib/ai/tables/registry";

/**
 * What the orchestrator keeps to merge two tables of the same tool into one (never sent to the model). `calls` =
 * every call merged into this table (the first is `args`).
 */
export type AttachedTable = { built: BuiltTable; tool: string; args: Record<string, unknown>; calls?: Array<Record<string, unknown>>; truncated?: boolean };

/** Two reads of the week table for different weeks ("השבוע מול שבוע שעבר"): one comparison table. */
export const isWeekPair = (a: AttachedTable, b: AttachedTable) =>
  a.tool === "get_bina_weekly_snapshot" && b.tool === a.tool && a.built.kind === "weekly_incoming" && b.built.kind === "weekly_incoming" && (a.args.start ?? null) !== (b.args.start ?? null);

export async function compareAttached(first: AttachedTable, next: AttachedTable, identity: string): Promise<{ artifact: AiTableArtifact; attached: AttachedTable } | null> {
  const start = (args: Record<string, unknown>) => (typeof args.start === "string" ? args.start : null);
  const built = compareWeeks([{ built: first.built, start: start(first.args) }, { built: next.built, start: start(next.args) }]);
  const calls = [{ ...first.args, compare: "weeks" }, { ...next.args, compare: "weeks" }];
  try {
    const saved = await saveTableExport({ ownerUserId: identity, kind: "purchase_table", spec: genericSpec("weekly_compare", first.tool, calls[0], calls.slice(1)) });
    return { artifact: tableArtifact(built, saved), attached: { built, tool: first.tool, args: calls[0], calls } };
  } catch {
    return null;
  }
}

/**
 * Two calls of the same tool and query shape (readiness of 91018, then of 91019) become ONE table: rows merged and
 * deduped, one stored spec that re-runs both calls on download. Returns null when saving fails (the caller keeps
 * the tables apart).
 */
export async function mergeAttached(first: AttachedTable, next: AttachedTable, identity: string): Promise<{ artifact: AiTableArtifact; attached: AttachedTable } | null> {
  const calls = [...(first.calls ?? [first.args]), next.args];
  const built = mergeBuilt([first.built, next.built], first.tool, calls);
  try {
    const saved = await saveTableExport({ ownerUserId: identity, kind: "purchase_table", spec: genericSpec(built.kind, first.tool, calls[0], calls.slice(1)) });
    const truncated = Boolean(first.truncated || next.truncated);
    return { artifact: tableArtifact(built, saved, { truncated }), attached: { built, tool: first.tool, args: calls[0], calls, truncated } };
  } catch {
    return null;
  }
}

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
): Promise<AiToolResult & { attached?: AttachedTable }> {
  if (!result.rowCount) return result;
  const built = buildTable(name, args, result.data);
  const table = built ? { ...built, freshness: result.freshness ?? null } : null;
  if (!shouldAttach(table, context.tableIntent) || !table) return result;
  try {
    const saved = await saveTableExport({ ownerUserId: context.identity, kind: "purchase_table", spec: genericSpec(table.kind, name, args) });
    const data = result.data as Record<string, unknown> | unknown[];
    const truncated = !Array.isArray(data) && Boolean(data && (data.truncated === true || data.detailTruncated === true || data.filesTruncated === true));
    const artifact = { ...tableArtifact(table, saved, { truncated }), filename: tableFilename(table.title, rangeText(args) || null) };
    const summary = tableSummaryForModel(table, artifact);
    // Keep the range evidence (procurement guards read data.range) and small results as they were.
    const range = !Array.isArray(data) && data && typeof data === "object" ? (data as { range?: unknown }).range : undefined;
    const modelData = table.rows.length > 30
      ? { ...summary, ...(range ? { range } : {}) }
      : Array.isArray(data) ? { rows: data, table: summary.table } : { ...data, table: summary.table };
    return { ...result, data: modelData, table: artifact, attached: { built: table, tool: name, args, truncated } };
  } catch {
    return result;
  }
}
