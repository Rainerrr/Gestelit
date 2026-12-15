import { NextResponse } from "next/server";
import { requireSalesScope } from "@/lib/auth/sales-session";
import { fetchSalesTeamSummary } from "@/lib/data/sales-team-summary";
import { resolveSalesActivityPeriod } from "@/lib/sales/activity-period";
import { salesErrorResponse } from "@/lib/sales/route-error";
import { cachedAppRead, searchParamsKey } from "@/lib/server/app-cache";

export const dynamic = "force-dynamic";

/**
 * Team page aggregates per rep (managers only). ?period=today|yesterday|week|month|90|year|custom (default week)
 * &dateFrom &dateTo (custom). See docs/sales-api-contract.md §5.9.
 */
export async function GET(request: Request) {
  try {
    const user = await requireSalesScope("sales_team_view");
    const params = new URL(request.url).searchParams;
    const period = resolveSalesActivityPeriod({
      period: params.get("period") || "week",
      dateFrom: params.get("dateFrom"),
      dateTo: params.get("dateTo"),
    })!;
    return NextResponse.json(await cachedAppRead("sales-team-summary", { u: user.id, q: searchParamsKey(params) }, () => fetchSalesTeamSummary(user.id, period)), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return salesErrorResponse(error, "SALES_TEAM_SUMMARY_FAILED");
  }
}
