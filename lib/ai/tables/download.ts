import { buildWorkbookBuffer } from "@/lib/export/xlsx";
import { loadTableExport, type AiTableExportKind } from "@/lib/ai/tables/store";
import { parseStoredPurchaseSpec, purchaseTableWorkbook, runPurchaseTable } from "@/lib/ai/tables/purchase-table";
import { inactiveTitle, parseStoredSalesSpec, runSalesActivityTable, salesActivityWorkbook } from "@/lib/ai/tables/sales-activity-table";
import { dayText, genericWorkbook, parseGenericSpec, rangeText, runGenericSpec } from "@/lib/ai/tables/registry";
import { runAiTool } from "@/lib/ai/tools/bina-tools";
import { getPortalSessionUser } from "@/lib/auth/portal-session";
import { canUseAiTool, type PortalRole } from "@/lib/auth/portal-policy";
import { latestBinaSync } from "@/lib/ai/tables/freshness";
import { tableFilename } from "@/lib/ai/tables/filename";
import { chartWorkbook, parseStoredChart } from "@/lib/ai/charts/build";
import { titleFilename } from "@/lib/ai/tables/filename";

/**
 * Download of an AI table artifact: owner check, then the stored spec is re-validated and re-run against the
 * database. Nothing in the file comes from model text. Shared by /api/admin/ai/tables/[id] (channel
 * "purchase_table": the legacy purchase spec or any registry table) and /api/sales/ai/tables/[id].
 * Links do not expire for their owner (§4.6). The role is the viewer's CURRENT role (read from the session
 * when the route does not pass it), so a demoted user cannot re-download a table the new role may not see.
 */
export type TableDownload =
  | { status: 200; body: Uint8Array; filename: string }
  | { status: 400 | 403 | 404; error: string };

export { tableFilename } from "@/lib/ai/tables/filename";

async function currentRole(viewer: { id: string; role?: PortalRole }): Promise<PortalRole | null> {
  if (viewer.role) return viewer.role;
  const user = await getPortalSessionUser();
  return user && user.id === viewer.id ? user.portal_role : null;
}

/** "הופק על ידי" (§3.7): the name the route passed, else the signed-in user's own name. */
async function viewerName(viewer: { id: string; name?: string | null }): Promise<string | null> {
  if (viewer.name) return viewer.name;
  try {
    const user = await getPortalSessionUser();
    return user && user.id === viewer.id ? user.full_name || user.email || null : null;
  } catch {
    return null;
  }
}

export async function buildTableDownload(input: {
  id: string;
  format: string | null;
  kind: AiTableExportKind;
  viewer: { id: string; canViewTeam?: boolean; role?: PortalRole; name?: string | null };
  signal?: AbortSignal;
}): Promise<TableDownload> {
  if ((input.format ?? "xlsx") !== "xlsx") return { status: 400, error: "UNSUPPORTED_FORMAT" };
  const loaded = await loadTableExport({ id: input.id, ownerUserId: input.viewer.id, kind: input.kind });
  if (loaded.status !== "ok") return { status: 404, error: "NOT_FOUND" };

  const generatedBy = await viewerName(input.viewer);
  // A chart's data (lib/ai/charts): the points the chat showed, as one §3.7 workbook. Same owner + hash checks.
  const chart = parseStoredChart(loaded.spec);
  if (chart) return { status: 200, body: await buildWorkbookBuffer(chartWorkbook(chart, { generatedBy })), filename: titleFilename(chart.title) };
  if (loaded.kind === "purchase_table") {
    const role = await currentRole(input.viewer);
    if (!role) return { status: 403, error: "FORBIDDEN" };
    const generic = parseGenericSpec(loaded.spec);
    if (generic) {
      if (!canUseAiTool(role, generic.tool, generic.args)) return { status: 403, error: "FORBIDDEN" };
      const table = await runGenericSpec(generic, { id: input.viewer.id, role }, (name, args, context) => runAiTool(name, args, context), input.signal);
      return {
        status: 200,
        body: await buildWorkbookBuffer(genericWorkbook(table, generic, { generatedBy, freshness: table.freshness ?? (await latestBinaSync()) })),
        filename: tableFilename(table.title, rangeText(generic.args) || null),
      };
    }
    if (!canUseAiTool(role, "build_purchase_table")) return { status: 403, error: "FORBIDDEN" };
    const result = await runPurchaseTable(parseStoredPurchaseSpec(loaded.spec), input.signal);
    return {
      status: 200,
      body: await buildWorkbookBuffer(purchaseTableWorkbook(result, { generatedBy, freshness: await latestBinaSync() })),
      filename: tableFilename(result.title, `${dayText(result.range.from)}–${dayText(result.range.to)}`),
    };
  }
  const spec = parseStoredSalesSpec(loaded.spec);
  let result;
  try {
    result = await runSalesActivityTable(spec, { id: input.viewer.id, canViewTeam: Boolean(input.viewer.canViewTeam) }, input.signal);
  } catch (error) {
    // A team board table for a viewer who no longer holds the team view.
    if (error instanceof Error && error.message === "AI_TABLE_FORBIDDEN") return { status: 403, error: "FORBIDDEN" };
    throw error;
  }
  return {
    status: 200,
    body: await buildWorkbookBuffer(salesActivityWorkbook(result, { generatedBy, freshness: await latestBinaSync() })),
    filename: spec.v === 3
      ? tableFilename(inactiveTitle(spec.inactive.days), null)
      : spec.v === 2
      ? tableFilename("פעילות מכירה לפי נציג", `${dayText(spec.board.from)}–${dayText(spec.board.to)}`)
      : tableFilename("פעילויות מכירה", null),
  };
}
