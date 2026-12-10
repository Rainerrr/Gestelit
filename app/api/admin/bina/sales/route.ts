import { NextResponse } from "next/server";
import { fetchBinaSales } from "@/lib/data/bina";
import { cachedBina } from "@/lib/server/bina-cache";
import { pagingParams, requireBinaAdmin, routeError } from "../_route-utils";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requireBinaAdmin(request);
    const params = pagingParams(request);
    return NextResponse.json(await cachedBina("sales", params, () => fetchBinaSales(params)));
  } catch (error) {
    return routeError(error, "BINA_SALES_FAILED");
  }
}
