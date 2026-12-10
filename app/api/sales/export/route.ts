import { NextResponse } from "next/server";
import { salesListParams } from "@/app/api/admin/sales-daily-log/_route-utils";
import { requireSalesScope } from "@/lib/auth/sales-session";
import { fetchSalesActivityFeed, isSalesActivityScope, SALES_ACTIVITY_FEED_MAX_LIMIT } from "@/lib/data/sales-activity-feed";
import { fetchSalesReportData, type SalesReportScope } from "@/lib/data/sales-log";
import { resolveSalesActivityPeriod } from "@/lib/sales/activity-period";
import { salesErrorResponse } from "@/lib/sales/route-error";
import { createSalesWorkbook, salesWorkbookFilename, salesWorkbookResponse, type SalesWorkbookOptions } from "@/lib/reports/sales-workbook";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Excel of the activity report, same filters as GET /api/sales/activities:
 * ?scope=mine|my_customers|team &period=... &clientRef= &status= &eventType= &client= (plus the legacy list filters),
 * and the activity screen's &outcome= &loggerId= &ownerId= (team) &due= &search=, resolved through the activity feed
 * so the file holds exactly the rows on screen (spec §4.5, §9).
 */

/** Feed pages read to resolve the screen-only filters (200 rows each). */
const EXPORT_FEED_MAX_PAGES = 50;

async function screenFilterIds(
  viewer: { id: string; canViewTeam: boolean },
  params: Parameters<typeof fetchSalesActivityFeed>[1],
): Promise<{ ids: Set<string>; truncated: boolean }> {
  const ids = new Set<string>();
  let offset = 0;
  for (let page = 0; page < EXPORT_FEED_MAX_PAGES; page += 1) {
    const result = await fetchSalesActivityFeed(viewer, { ...params, summary: false, limit: SALES_ACTIVITY_FEED_MAX_LIMIT, offset });
    for (const row of result.rows) ids.add(String(row.id));
    offset += result.rows.length;
    if (result.rows.length < SALES_ACTIVITY_FEED_MAX_LIMIT || offset >= Number(result.count ?? 0)) return { ids, truncated: false };
  }
  return { ids, truncated: true };
}
export async function GET(request: Request) {
  try {
    const user = await requireSalesScope("sales_export");
    const url = new URL(request.url);
    const scopeParam = url.searchParams.get("scope") || "mine";
    if (!isSalesActivityScope(scopeParam)) return NextResponse.json({ error: "SALES_ACTIVITY_FILTER_INVALID" }, { status: 400 });
    if (scopeParam === "team" && !user.scopes.includes("sales_team_view")) {
      return NextResponse.json({ error: "SALES_FORBIDDEN" }, { status: 403 });
    }
    const clientRef = url.searchParams.get("clientRef")?.trim() || undefined;
    if (clientRef && (clientRef.length > 100 || !/^(bina|local|name):/.test(clientRef))) {
      return NextResponse.json({ error: "SALES_ACTIVITY_FILTER_INVALID" }, { status: 400 });
    }
    const period = resolveSalesActivityPeriod({
      period: url.searchParams.get("period"),
      dateFrom: url.searchParams.get("dateFrom"),
      dateTo: url.searchParams.get("dateTo"),
    });
    const filters = { ...salesListParams(request), ...(period ? { dateFrom: period.from, dateTo: period.to } : {}) };
    const scope: SalesReportScope = {
      ...(scopeParam === "mine" ? { salesUserId: user.id } : {}),
      ...(scopeParam === "my_customers" ? { accountManagerSalesUserId: user.id } : {}),
      ...(clientRef ? { clientRef } : {}),
    };
    const screen = {
      outcome: url.searchParams.get("outcome"),
      loggerId: url.searchParams.get("loggerId"),
      ownerId: scopeParam === "team" ? url.searchParams.get("ownerId") : null,
      due: url.searchParams.get("due"),
      search: url.searchParams.get("search"),
    };
    const resolved = Object.values(screen).some(Boolean)
      ? await screenFilterIds(
        { id: user.id, canViewTeam: user.scopes.includes("sales_team_view") },
        {
          scope: scopeParam,
          period,
          dateFrom: period ? null : url.searchParams.get("dateFrom"),
          dateTo: period ? null : url.searchParams.get("dateTo"),
          clientRef: clientRef ?? null,
          status: url.searchParams.get("status"),
          eventType: url.searchParams.get("eventType"),
          ...screen,
        },
      )
      : null;
    // The feed already applied the screen's search; the legacy list search must not narrow the rows a second time.
    const report = await fetchSalesReportData(resolved ? { ...filters, search: null } : filters, scope, resolved ? { onlyIds: resolved.ids, idsTruncated: resolved.truncated } : {});
    const options: SalesWorkbookOptions = {
      scope: scopeParam === "team" ? "admin" : scopeParam === "my_customers" ? "my_customers" : "personal",
      area: scopeParam === "team" ? "פעילות הצוות" : scopeParam === "my_customers" ? "פעילות הלקוחות שלי" : "הפעילות שלי",
      ownerName: user.full_name,
      filters: screen.search ? { ...filters, search: screen.search } : filters,
    };
    const workbook = await createSalesWorkbook(report, options);
    // §3.7: "{area} {search?} {from}–{to}.xlsx" in Hebrew (was gestelit-team-2026-12-10.xlsx).
    return salesWorkbookResponse(workbook, salesWorkbookFilename(report, options));
  } catch (error) {
    return salesErrorResponse(error, "SALES_EXPORT_FAILED");
  }
}
