import { NextResponse } from "next/server";
import { createErrorResponse, requireAdminPassword } from "@/lib/auth/permissions";
import { fetchHrSettings } from "@/lib/data/attendance";
import { fetchWorkerComparison } from "@/lib/data/labor-report";
import { parseLaborRange } from "@/lib/labor/labor-math";

export const dynamic = "force-dynamic";

/** "השוואת עובדים": output vs each station's rated speed, with setup/stoppage reasons ranked by time. */
export async function GET(request: Request) {
  try {
    await requireAdminPassword(request);
    const url = new URL(request.url);
    const range = parseLaborRange(url.searchParams.get("from"), url.searchParams.get("to"));
    if (!range) return NextResponse.json({ error: "INVALID_RANGE" }, { status: 400 });
    const settings = await fetchHrSettings();
    const result = await fetchWorkerComparison(range, settings.lowOutputPct);
    return NextResponse.json(
      { range, lowOutputPct: settings.lowOutputPct, ...result },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return createErrorResponse(error);
  }
}
