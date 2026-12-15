import { NextResponse } from "next/server";
import { fetchBinaManufacturingOverview } from "@/lib/data/bina";
import { requireBinaAdmin, routeError } from "../_route-utils";
import { cachedBinaKey } from "@/lib/server/bina-cache";

export const dynamic = "force-dynamic";
const CACHE_TTL_MS = 2 * 60 * 1000;
// Its "managed" count reads Gestelit jobs too: never serve it more than 10 minutes old.
const OVERVIEW_MAX_STALE_MS = 10 * 60 * 1000;

export async function GET(request: Request) {
  try {
    await requireBinaAdmin(request);
    const overview = await cachedBinaKey("bina:manufacturing-overview:2024-11", fetchBinaManufacturingOverview, CACHE_TTL_MS, OVERVIEW_MAX_STALE_MS);
    return NextResponse.json({ overview });
  } catch (error) {
    return routeError(error, "BINA_OVERVIEW_FAILED");
  }
}
