import { NextResponse } from "next/server";
import { fetchBinaSuppliers } from "@/lib/data/bina";
import { cachedBina } from "@/lib/server/bina-cache";
import { pagingParams, requireBinaAdmin, routeError } from "../_route-utils";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requireBinaAdmin(request);
    const params = pagingParams(request);
    return NextResponse.json(await cachedBina("suppliers", params, () => fetchBinaSuppliers(params)));
  } catch (error) {
    return routeError(error, "BINA_SUPPLIERS_FAILED");
  }
}
