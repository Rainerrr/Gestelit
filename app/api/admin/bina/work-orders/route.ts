import { BINA_OPERATIONAL_START } from "@/lib/bina/operational-scope";
import { NextResponse } from "next/server";
import { fetchBinaWorkOrders } from "@/lib/data/bina";
import { fetchIncomingWorkOrdersCached } from "@/lib/server/bina-reads";
import { pagingParams, requireBinaAdmin, routeError } from "../_route-utils";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requireBinaAdmin(request);
    const searchParams = new URL(request.url).searchParams;
    const history = searchParams.get("history") === "all";
    // Default to orders BINA still has open; `status=all` also lists shipped and cancelled ones.
    const openOnly = searchParams.get("status") !== "all";
    const paging = pagingParams(request);
    // Incoming orders (not yet released) come from the server cache (lib/server/bina-reads.ts, perf Dec 2026).
    if (searchParams.get("incoming") === "true") {
      return NextResponse.json(await fetchIncomingWorkOrdersCached({
        search: paging.search, limit: paging.limit, offset: paging.offset, history, openOnly,
      }));
    }
    const result = await fetchBinaWorkOrders({
      ...paging,
      dateFrom: history ? undefined : BINA_OPERATIONAL_START,
      incomingOnly: false,
      openOnly,
    });
    return NextResponse.json(result);
  } catch (error) {
    return routeError(error, "BINA_WORK_ORDERS_FAILED");
  }
}
