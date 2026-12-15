import { NextResponse } from "next/server";
import { requireSalesScope } from "@/lib/auth/sales-session";
import { fetchSalesJobs } from "@/lib/data/sales-jobs";
import { normalizeSalesInteger } from "@/lib/data/sales-log-utils";
import { resolveSalesScope } from "@/lib/sales/scope";
import { salesErrorResponse } from "@/lib/sales/route-error";
import { cachedAppRead, searchParamsKey } from "@/lib/server/app-cache";

export const dynamic = "force-dynamic";

/** "איפה העבודה?" lookup: ?q=<customer name or pk"a> &customerCode= &open=0 &scope=personal|team */
export async function GET(request: Request) {
  try {
    const user = await requireSalesScope("sales_personal_view");
    const params = new URL(request.url).searchParams;
    const canViewTeam = user.scopes.includes("sales_team_view");
    const scope = resolveSalesScope(params.get("scope"), canViewTeam);
    // Server cache per viewer and parameters (lib/server/app-cache.ts). Floor state changes without an app write in
    // the sales domain, so it is reloaded after a minute (served once more while the reload runs, never past 5 min).
    const result = await cachedAppRead("sales-jobs", { u: user.id, team: scope === "team", q: searchParamsKey(params) }, () => fetchSalesJobs({
      salesUserId: user.id,
      canViewTeam: scope === "team",
      q: params.get("q"),
      customerCode: normalizeSalesInteger(params.get("customerCode")),
      openOnly: params.get("open") !== "0",
      limit: Number(params.get("limit") ?? 50),
    }), { freshMs: 60_000, maxStaleMs: 5 * 60_000 });
    return NextResponse.json({ ...result, scope, canViewTeam }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return salesErrorResponse(error, "SALES_JOBS_FAILED");
  }
}
