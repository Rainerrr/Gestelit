import { NextResponse } from "next/server";
import { createErrorResponse, requireAdminPassword } from "@/lib/auth/permissions";
import { fetchAdminDashboardCached } from "@/lib/data/admin-home-dashboard";
import { isDashboardPeriod } from "@/lib/dashboard/period";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/dashboard/summary?period=month|quarter|year|custom&from=YYYY-MM-DD&to=YYYY-MM-DD
 * The admin home dashboard in one response (one database call). Admin only, like every /api/admin route.
 */
export async function GET(request: Request) {
  try {
    await requireAdminPassword(request, { allowQueryPassword: false });
    const url = new URL(request.url);
    const raw = url.searchParams.get("period");
    const period = isDashboardPeriod(raw) ? raw : "month";
    const dashboard = await fetchAdminDashboardCached({ period, from: url.searchParams.get("from"), to: url.searchParams.get("to") });
    return NextResponse.json(dashboard, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return createErrorResponse(error, "ADMIN_DASHBOARD_FAILED");
  }
}
