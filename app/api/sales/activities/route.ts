import { NextResponse } from "next/server";
import { requireSalesScope } from "@/lib/auth/sales-session";
import {
  fetchSalesActivityFeed,
  isSalesActivityScope,
  isSalesActivitySort,
} from "@/lib/data/sales-activity-feed";
import { resolveSalesActivityPeriod } from "@/lib/sales/activity-period";
import { salesErrorResponse } from "@/lib/sales/route-error";
import { cachedAppRead, searchParamsKey } from "@/lib/server/app-cache";

export const dynamic = "force-dynamic";

/**
 * Activity report list (A4). See docs/sales-api-contract.md for every parameter.
 * ?scope=mine|my_customers|team &period=today|yesterday|week|month|90|year|custom &dateFrom &dateTo
 * &clientRef &status &eventType &loggerId &ownerId &outcome &due=overdue|today|upcoming &search
 * &sort=newest|oldest|callback &limit &offset &summary=0
 * Aliases used by the UI spec: scope=my-customers, type=, logger=, owner=.
 */
export async function GET(request: Request) {
  try {
    const user = await requireSalesScope("sales_personal_view");
    const params = new URL(request.url).searchParams;
    const rawScope = params.get("scope") || "mine";
    const scopeParam = rawScope === "my-customers" ? "my_customers" : rawScope;
    const sortParam = params.get("sort") || "newest";
    if (!isSalesActivityScope(scopeParam) || !isSalesActivitySort(sortParam)) {
      return NextResponse.json({ error: "SALES_ACTIVITY_FILTER_INVALID" }, { status: 400 });
    }
    const period = resolveSalesActivityPeriod({
      period: params.get("period"),
      dateFrom: params.get("dateFrom"),
      dateTo: params.get("dateTo"),
    });
    const canViewTeam = user.scopes.includes("sales_team_view");
    // Server cache per viewer and parameters (lib/server/app-cache.ts); every app write drops it.
    const result = await cachedAppRead("sales-activities", { u: user.id, team: canViewTeam, q: searchParamsKey(params) }, () => fetchSalesActivityFeed(
      { id: user.id, canViewTeam },
      {
        scope: scopeParam,
        projection: params.get("projection") === "totals" ? "totals" : params.get("projection") === "recent" ? "recent" : undefined,
        sort: sortParam,
        period,
        // Without a period chip, dateFrom/dateTo are raw ISO bounds.
        dateFrom: period ? null : params.get("dateFrom"),
        dateTo: period ? null : params.get("dateTo"),
        clientRef: params.get("clientRef"),
        client: params.get("client"),
        search: params.get("search"),
        status: params.get("status"),
        eventType: params.get("eventType") ?? params.get("type"),
        loggerId: params.get("loggerId") ?? params.get("logger"),
        ownerId: params.get("ownerId") ?? params.get("owner"),
        outcome: params.get("outcome"),
        due: params.get("due"),
        summary: params.get("summary") !== "0",
        limit: Number(params.get("limit") ?? 50),
        offset: Number(params.get("offset") ?? 0),
      },
    ));
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return salesErrorResponse(error, "SALES_ACTIVITIES_FAILED");
  }
}
