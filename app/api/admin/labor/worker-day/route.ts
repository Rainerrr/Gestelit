import { NextResponse } from "next/server";
import { createErrorResponse } from "@/lib/auth/permissions";
import { requireHrUser } from "@/lib/auth/hr-route";
import { fetchWorkerDays } from "@/lib/data/attendance-reconciliation";
import { parseLaborRange } from "@/lib/labor/labor-math";

export const dynamic = "force-dynamic";

/** "יום עובד": gross includes attendance, so this tab is HR-gated. */
export async function GET(request: Request) {
  try {
    await requireHrUser(request);
    const url = new URL(request.url);
    const range = parseLaborRange(url.searchParams.get("from"), url.searchParams.get("to"));
    if (!range) return NextResponse.json({ error: "INVALID_RANGE" }, { status: 400 });
    const rows = await fetchWorkerDays(range);
    return NextResponse.json({ range, rows }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return createErrorResponse(error);
  }
}
