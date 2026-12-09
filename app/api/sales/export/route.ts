import { NextResponse } from "next/server";
import { salesListParams } from "@/app/api/admin/sales-daily-log/_route-utils";
import { requireSalesScope } from "@/lib/auth/sales-session";
import { isSalesActivityScope } from "@/lib/data/sales-activity-feed";
import { fetchSalesReportData, type SalesReportScope } from "@/lib/data/sales-log";
import { resolveSalesActivityPeriod } from "@/lib/sales/activity-period";
import { salesErrorResponse } from "@/lib/sales/route-error";
import { createSalesWorkbook } from "@/lib/reports/sales-workbook";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Excel of the activity report, same filters as GET /api/sales/activities:
 * ?scope=mine|my_customers|team &period=... &clientRef= &status= &eventType= &client= (plus the legacy list filters).
 */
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
    const report = await fetchSalesReportData(filters, scope);
    const workbook = await createSalesWorkbook(report, {
      scope: scopeParam === "team" ? "admin" : scopeParam === "my_customers" ? "my_customers" : "personal",
      ownerName: user.full_name,
      filters,
    });
    const date = new Date().toISOString().slice(0, 10);
    const name = scopeParam === "team" ? "team" : scopeParam === "my_customers" ? "my-customers" : "my-sales";
    return new NextResponse(new Uint8Array(workbook), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="gestelit-${name}-${date}.xlsx"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return salesErrorResponse(error, "SALES_EXPORT_FAILED");
  }
}
