import { NextResponse } from "next/server";
import { salesListParams } from "@/app/api/admin/sales-daily-log/_route-utils";
import { requireSalesScope } from "@/lib/auth/sales-session";
import { fetchSalesActivities, fetchSalesPortfolioClients, fetchSalesUserActivities, fetchSalesUserDashboard } from "@/lib/data/sales-log";
import { fetchOpenSalesFollowUps } from "@/lib/data/sales-followups";
import { resolveSalesScope } from "@/lib/sales/scope";
import { cachedAppRead, searchParamsKey } from "@/lib/server/app-cache";

export const dynamic = "force-dynamic";

/**
 * "הפעילות שלי". ?scope=personal|team: a manager (sales_team_view) gets the whole team by default and
 * "personal" narrows it; anyone else always gets personal. The portfolio is always the viewer's own customers.
 */
export async function GET(request: Request) {
  try {
    const user = await requireSalesScope("sales_personal_view");
    const params = salesListParams(request);
    const canViewTeam = user.scopes.includes("sales_team_view");
    const scope = resolveSalesScope(new URL(request.url).searchParams.get("scope"), canViewTeam);
    const teamWide = scope === "team";
    // Server cache per viewer and parameters (lib/server/app-cache.ts); every app write drops it.
    const query = searchParamsKey(new URL(request.url).searchParams);
    // The Today queue needs only due dates. Avoid rebuilding the portfolio,
    // recent log and financial totals on every personal follow-up refresh.
    if (query.view === "followups" && !teamWide) {
      const result = await cachedAppRead("sales-personal-followups", { u: user.id }, () =>
        fetchOpenSalesFollowUps({ salesUserId: user.id, limit: 30 }),
      );
      return NextResponse.json({
        scope,
        followUps: result.rows,
        followUpCounts: { total: result.total, overdue: result.overdue, dueToday: result.dueToday, today: result.today },
      }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const [summary, followUps, recent, portfolio] = await cachedAppRead("sales-dashboard", { u: user.id, name: user.full_name, team: canViewTeam, q: query }, () => Promise.all([
      fetchSalesUserDashboard(teamWide ? null : user.id, params),
      // Open follow-ups by follow-up date, regardless of when the activity was logged.
      fetchOpenSalesFollowUps({ salesUserId: teamWide ? null : user.id, limit: 30 }),
      teamWide ? fetchSalesActivities({ ...params, limit: 20 }) : fetchSalesUserActivities(user.id, { ...params, limit: 20 }),
      fetchSalesPortfolioClients({
        salesUserId: user.id,
        salesperson: user.full_name,
        search: params.client,
        limit: 12,
      }),
    ]));
    return NextResponse.json({
      user,
      scope,
      canViewTeam,
      summary,
      followUps: followUps.rows,
      followUpCounts: { total: followUps.total, overdue: followUps.overdue, dueToday: followUps.dueToday, today: followUps.today },
      recent: recent.rows,
      portfolio: portfolio.rows,
      portfolioCount: portfolio.count,
      portfolioCoverage: portfolio.coverage,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "SALES_DASHBOARD_FAILED";
    const status = message === "SALES_UNAUTHORIZED" ? 401 : message === "SALES_FORBIDDEN" ? 403 : 500;
    return NextResponse.json({ error: status === 500 ? "SALES_DASHBOARD_FAILED" : message }, { status });
  }
}
