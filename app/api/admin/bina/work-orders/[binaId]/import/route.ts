import { NextResponse } from "next/server";
import { importBinaWorkOrderToGestelit } from "@/lib/data/bina";
import { normalizeReleaseDate } from "@/lib/data/job-release";
import { requireBinaAdmin, routeError } from "../../../_route-utils";
import { invalidateBinaCache } from "@/lib/server/bina-cache";
import { invalidateIncomingWorkOrders } from "@/lib/server/bina-reads";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ binaId: string }> }) {
  try {
    await requireBinaAdmin(request);
    const { binaId } = await context.params;
    const body = await request.json().catch(() => ({}));
    let releaseAt: string | null;
    try {
      releaseAt = normalizeReleaseDate(typeof body?.release_date === "string" ? body.release_date : null);
    } catch {
      return NextResponse.json({ error: "INVALID_RELEASE_DATE" }, { status: 400 });
    }
    const payload = {
      releaseAt,
      pipeline_preset_id: typeof body?.pipeline_preset_id === "string" ? body.pipeline_preset_id : null,
      station_ids: Array.isArray(body?.station_ids) ? body.station_ids.filter((id: unknown) => typeof id === "string") : [],
      dryRun: body?.dryRun !== false,
      previewHash: typeof body?.previewHash === "string" ? body.previewHash : undefined,
      readinessConfirmed: body?.readinessConfirmed === true,
      first_product_approval_flags:
        body?.first_product_approval_flags && typeof body.first_product_approval_flags === "object"
          ? body.first_product_approval_flags
          : undefined,
    };
    const result = await importBinaWorkOrderToGestelit(decodeURIComponent(binaId), payload);
    if (!payload.dryRun) {
      // The order now has a Gestelit job: it leaves the incoming list and counts as managed, at once.
      invalidateIncomingWorkOrders();
      invalidateBinaCache("bina:manufacturing-overview");
      invalidateBinaCache("bina:admin-dashboard");
    }
    return NextResponse.json(result);
  } catch (error) {
    return routeError(error, "BINA_WORK_ORDER_IMPORT_FAILED");
  }
}
