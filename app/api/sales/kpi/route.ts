import { NextResponse } from "next/server";
import { requireSalesScope } from "@/lib/auth/sales-session";
import { fetchSalesMonthInvoiced } from "@/lib/data/sales-kpi";
import { israelDate, monthStart } from "@/lib/sales/dates";
import { resolveSalesScope } from "@/lib/sales/scope";
import { salesErrorResponse } from "@/lib/sales/route-error";

export const dynamic = "force-dynamic";

/** "חשבוניות החודש": ?month=YYYY-MM (default: this month in Israel) &scope=personal|team */
export async function GET(request: Request) {
  try {
    const user = await requireSalesScope("sales_personal_view");
    const params = new URL(request.url).searchParams;
    const month = monthStart(params.get("month"), israelDate().slice(0, 7));
    if (!month) return NextResponse.json({ error: "SALES_KPI_MONTH_INVALID" }, { status: 400 });
    const scope = resolveSalesScope(params.get("scope"), user.scopes.includes("sales_team_view"));
    return NextResponse.json(await fetchSalesMonthInvoiced({ salesUserId: user.id, monthStart: month, scope }), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return salesErrorResponse(error, "SALES_KPI_FAILED");
  }
}
