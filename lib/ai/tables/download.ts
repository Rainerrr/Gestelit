import { buildWorkbookBuffer } from "@/lib/export/xlsx";
import { loadTableExport, type AiTableExportKind } from "@/lib/ai/tables/store";
import { parseStoredPurchaseSpec, purchaseTableWorkbook, runPurchaseTable } from "@/lib/ai/tables/purchase-table";
import { parseStoredSalesSpec, runSalesActivityTable, salesActivitySheets } from "@/lib/ai/tables/sales-activity-table";
import { genericWorkbook, parseGenericSpec, runGenericSpec } from "@/lib/ai/tables/registry";
import { runAiTool } from "@/lib/ai/tools/bina-tools";
import { getPortalSessionUser } from "@/lib/auth/portal-session";
import { canUseAiTool, type PortalRole } from "@/lib/auth/portal-policy";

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

const safeName = (value: string) => value.replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
const day = (date = new Date()) => new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", day: "numeric", month: "numeric", year: "numeric" }).format(date).replace(/\//g, ".");

async function currentRole(viewer: { id: string; role?: PortalRole }): Promise<PortalRole | null> {
  if (viewer.role) return viewer.role;
  const user = await getPortalSessionUser();
  return user && user.id === viewer.id ? user.portal_role : null;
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

  if (loaded.kind === "purchase_table") {
    const role = await currentRole(input.viewer);
    if (!role) return { status: 403, error: "FORBIDDEN" };
    const generic = parseGenericSpec(loaded.spec);
    if (generic) {
      if (!canUseAiTool(role, generic.tool, generic.args)) return { status: 403, error: "FORBIDDEN" };
      const table = await runGenericSpec(generic, { id: input.viewer.id, role }, (name, args, context) => runAiTool(name, args, context), input.signal);
      return {
        status: 200,
        body: await buildWorkbookBuffer(genericWorkbook(table, generic, { generatedBy: input.viewer.name ?? null })),
        filename: `${safeName(table.title)} ${day()}.xlsx`,
      };
    }
    if (!canUseAiTool(role, "build_purchase_table")) return { status: 403, error: "FORBIDDEN" };
    const result = await runPurchaseTable(parseStoredPurchaseSpec(loaded.spec), input.signal);
    return {
      status: 200,
      body: await buildWorkbookBuffer(purchaseTableWorkbook(result, { generatedBy: input.viewer.name ?? null })),
      filename: `${safeName(result.title)} ${result.range.from}–${result.range.to}.xlsx`,
    };
  }
  const result = await runSalesActivityTable(parseStoredSalesSpec(loaded.spec), { id: input.viewer.id, canViewTeam: Boolean(input.viewer.canViewTeam) }, input.signal);
  const today = new Date().toISOString().slice(0, 10);
  return {
    status: 200,
    body: await buildWorkbookBuffer({ sheets: salesActivitySheets(result) }),
    filename: `פעילויות מכירה ${today}.xlsx`,
  };
}
