import { NextResponse } from "next/server";
import { fetchBinaWeekly } from "@/lib/data/bina-weekly";
import { cachedBina } from "@/lib/server/bina-cache";
import { israelDate } from "@/lib/manufacturing/overview";
import { requireBinaAdmin, routeError } from "../_route-utils";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    await requireBinaAdmin(request);
    const start = new URL(request.url).searchParams.get("start") ?? undefined;
    // No start = the current week, so the Israel day is part of the key.
    const result = await cachedBina("weekly", { start: start ?? null, today: start ? null : israelDate() }, () => fetchBinaWeekly(start));
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof Error && error.message === "INVALID_WEEK_START") return NextResponse.json({ error: error.message }, { status: 400 });
    return routeError(error, "WEEKLY_DATA_UNAVAILABLE");
  }
}
