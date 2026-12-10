import { NextResponse } from "next/server";
import { fetchBinaFinance } from "@/lib/data/bina";
import { cachedBina } from "@/lib/server/bina-cache";
import { financeParams, requireBinaAdmin, routeError } from "../_route-utils";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requireBinaAdmin(request);
    const params = financeParams(request);
    // overdueOnly compares with "now": the hour is part of its key.
    const hour = params.overdueOnly ? new Date().toISOString().slice(0, 13) : null;
    return NextResponse.json(await cachedBina("finance", { ...params, hour }, () => fetchBinaFinance(params)));
  } catch (error) {
    return routeError(error, "BINA_FINANCE_FAILED");
  }
}
