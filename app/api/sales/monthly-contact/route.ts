import { NextResponse } from "next/server";
import { requireSalesScope } from "@/lib/auth/sales-session";
import { fetchSalesMonthlyContact } from "@/lib/data/sales-log";
import { resolveSalesScope } from "@/lib/sales/scope";
import { salesErrorResponse } from "@/lib/sales/route-error";

export const dynamic = "force-dynamic";

/** Monthly contact (B2): ?scope=personal|team &missing=1 (only customers not contacted this month) &limit &offset */
export async function GET(request: Request) {
  try {
    const user = await requireSalesScope("sales_personal_view");
    const params = new URL(request.url).searchParams;
    const scope = resolveSalesScope(params.get("scope"), user.scopes.includes("sales_team_view"));
    const result = await fetchSalesMonthlyContact({
      salesUserId: user.id,
      scope,
      onlyMissing: params.get("missing") === "1",
      limit: Number(params.get("limit") ?? 100),
      offset: Number(params.get("offset") ?? 0),
    });
    return NextResponse.json({ ...result, scope }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return salesErrorResponse(error, "SALES_MONTHLY_CONTACT_FAILED");
  }
}
