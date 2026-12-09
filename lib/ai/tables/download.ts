import { buildWorkbookBuffer } from "@/lib/export/xlsx";
import { loadTableExport, type AiTableExportKind } from "@/lib/ai/tables/store";
import { parseStoredPurchaseSpec, purchaseTableSheets, runPurchaseTable } from "@/lib/ai/tables/purchase-table";
import { parseStoredSalesSpec, runSalesActivityTable, salesActivitySheets } from "@/lib/ai/tables/sales-activity-table";

/**
 * Download of an AI table artifact: owner + expiry check, then the stored spec
 * is re-validated and re-run against the database. Nothing in the file comes
 * from model text. Shared by /api/admin/ai/tables/[id] and /api/sales/ai/tables/[id].
 */
export type TableDownload =
  | { status: 200; body: Uint8Array; filename: string }
  | { status: 400 | 404 | 410; error: string };

export async function buildTableDownload(input: {
  id: string;
  format: string | null;
  kind: AiTableExportKind;
  viewer: { id: string; canViewTeam?: boolean };
  signal?: AbortSignal;
}): Promise<TableDownload> {
  if ((input.format ?? "xlsx") !== "xlsx") return { status: 400, error: "UNSUPPORTED_FORMAT" };
  const loaded = await loadTableExport({ id: input.id, ownerUserId: input.viewer.id, kind: input.kind });
  if (loaded.status === "expired") return { status: 410, error: "TABLE_EXPIRED" };
  if (loaded.status !== "ok") return { status: 404, error: "NOT_FOUND" };
  if (loaded.kind === "purchase_table") {
    const result = await runPurchaseTable(parseStoredPurchaseSpec(loaded.spec), input.signal);
    return {
      status: 200,
      body: await buildWorkbookBuffer({ sheets: purchaseTableSheets(result) }),
      filename: `${result.title.replace(/[:]/g, "")} ${result.range.from} עד ${result.range.to}.xlsx`,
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
