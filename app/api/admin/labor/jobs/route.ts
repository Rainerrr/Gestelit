import { NextResponse } from "next/server";
import { createErrorResponse, requireAdminPassword } from "@/lib/auth/permissions";
import { canAccessHr } from "@/lib/auth/hr-access";
import { fetchJobLabor } from "@/lib/data/labor-report";
import { parseLaborRange } from "@/lib/labor/labor-math";

export const dynamic = "force-dynamic";

/** "עלות פק״ע": hours per PKA for admins; labour cost (from hourly rates) only with HR access. */
export async function GET(request: Request) {
  try {
    const { user } = await requireAdminPassword(request);
    const url = new URL(request.url);
    const range = parseLaborRange(url.searchParams.get("from"), url.searchParams.get("to"));
    if (!range) return NextResponse.json({ error: "INVALID_RANGE" }, { status: 400 });
    const includeCost = canAccessHr(user);
    const jobs = await fetchJobLabor(range, { includeCost });
    return NextResponse.json({ range, includeCost, jobs }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return createErrorResponse(error);
  }
}
