import { NextResponse } from "next/server";
import { requireSalesScope } from "@/lib/auth/sales-session";
import { fetchSalesDormantClients } from "@/lib/data/sales-log";
import { fetchSalesOwnerContactCounts, sumOwnerCounts } from "@/lib/data/sales-client-index";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Customers without a recent contact. ?bucket=attention|dormant|unknown &limit &offset
 * &owner=<uuid>|all (managers only; reps always get their own customers).
 * Adds `buckets` (counts for the same owner scope) and, for managers, `owners` (counts per owner).
 */
export async function GET(request: Request) {
  try {
    const user = await requireSalesScope("sales_personal_view");
    const url = new URL(request.url);
    const canViewTeam = user.scopes.includes("sales_team_view");
    const requestedBucket = url.searchParams.get("bucket");
    const bucket = ["attention", "dormant", "unknown"].includes(requestedBucket ?? "")
      ? requestedBucket as "attention" | "dormant" | "unknown"
      : null;
    const ownerParam = url.searchParams.get("owner")?.trim() || null;
    if (canViewTeam && ownerParam && ownerParam !== "all" && !UUID.test(ownerParam)) {
      return NextResponse.json({ error: "SALES_DORMANT_FILTER_INVALID" }, { status: 400 });
    }
    const ownerId = canViewTeam ? ownerParam : null;
    const [result, owners] = await Promise.all([
      fetchSalesDormantClients({
        salesUserId: user.id,
        salesperson: user.full_name,
        ownerId,
        bucket,
        limit: Number(url.searchParams.get("limit") ?? 100),
        offset: Number(url.searchParams.get("offset") ?? 0),
      }),
      fetchSalesOwnerContactCounts(user.id),
    ]);
    const effectiveOwner = ownerId ?? user.id;
    const scoped = owners
      ? owners.filter((row) => (effectiveOwner === "all" ? true : row.sales_user_id === effectiveOwner))
      : null;
    const sum = scoped ? sumOwnerCounts(scoped) : null;
    return NextResponse.json({
      ...result,
      owner: effectiveOwner,
      buckets: sum ? { attention: sum.attention, dormant: sum.dormant, unknown: sum.unknown, not_contacted_this_month: sum.month } : null,
      ...(canViewTeam ? { owners } : {}),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const code = error instanceof Error ? error.message : "SALES_DORMANT_FAILED";
    if (code === "SALES_UNAUTHORIZED") return NextResponse.json({ error: code }, { status: 401 });
    if (code === "SALES_FORBIDDEN") return NextResponse.json({ error: code }, { status: 403 });
    console.error("SALES_DORMANT_FAILED", error);
    return NextResponse.json({ error: "SALES_DORMANT_FAILED" }, { status: 500 });
  }
}
