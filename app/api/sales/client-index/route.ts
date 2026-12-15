import { NextResponse } from "next/server";
import { requireSalesScope } from "@/lib/auth/sales-session";
import {
  fetchSalesClientIndexCounts,
  fetchSalesClientIndexList,
  isSalesClientIndexBucket,
  isSalesClientIndexView,
  SALES_CLIENT_INDEX_SORTS,
  type SalesClientIndexSort,
} from "@/lib/data/sales-client-index";
import {
  BinaClientValidationError,
  createPendingBinaClient,
  type PendingBinaClientInput,
} from "@/lib/data/bina-client-onboarding";

import { cachedAppRead, searchParamsKey } from "@/lib/server/app-cache";

export const dynamic = "force-dynamic";

/**
 * Customer list (spec §4.6). ?view=mine|dormant|all &bucket=attention|dormant|unknown|month &owner=<uuid> (managers)
 * &search &sort=name|last_contact|invoiced &limit (30, max 200) &offset &counts=0
 * Without `view`, the legacy `mine` flag decides (reps are always "mine"; mine=false lets a manager list everyone).
 * Reps may list every customer; rows they do not own come back "limited" (no contact details, jobs or money).
 */
export async function GET(request: Request) {
  try {
    const user = await requireSalesScope("sales_personal_view");
    const url = new URL(request.url);
    const params = url.searchParams;
    const canViewTeam = user.scopes.includes("sales_team_view");
    const viewParam = params.get("view");
    const bucketParam = params.get("bucket");
    const sortParam = params.get("sort");
    if ((viewParam && !isSalesClientIndexView(viewParam)) || (bucketParam && !isSalesClientIndexBucket(bucketParam))
      || (sortParam && !(SALES_CLIENT_INDEX_SORTS as readonly string[]).includes(sortParam))) {
      return NextResponse.json({ error: "SALES_CLIENT_INDEX_FILTER_INVALID" }, { status: 400 });
    }
    const view = viewParam && isSalesClientIndexView(viewParam)
      ? viewParam
      : canViewTeam && params.get("mine") === "false" ? "all" : "mine";
    const viewer = { id: user.id, canViewTeam };
    const ownerId = params.get("owner") || params.get("ownerId");
    // Server cache per viewer and parameters (lib/server/app-cache.ts); every app write drops it.
    const [list, counts] = await cachedAppRead("sales-client-index", { u: user.id, team: canViewTeam, q: searchParamsKey(params) }, () => Promise.all([
      fetchSalesClientIndexList(viewer, {
        view,
        bucket: bucketParam && isSalesClientIndexBucket(bucketParam) ? bucketParam : null,
        ownerId,
        search: params.get("search"),
        sort: sortParam as SalesClientIndexSort | null,
        limit: Number(params.get("limit") ?? 30),
        offset: Number(params.get("offset") ?? 0),
      }),
      params.get("counts") === "0" ? Promise.resolve(null) : fetchSalesClientIndexCounts(viewer, canViewTeam ? ownerId : null),
    ]));
    return NextResponse.json({ ...list, counts }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof Error && error.message === "SALES_UNAUTHORIZED") {
      return NextResponse.json({ error: "SALES_UNAUTHORIZED" }, { status: 401 });
    }
    if (error instanceof Error && error.message === "SALES_FORBIDDEN") {
      return NextResponse.json({ error: "SALES_FORBIDDEN" }, { status: 403 });
    }
    if (error instanceof Error && error.message === "SALES_CLIENT_INDEX_FILTER_INVALID") {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error("CLIENT_INDEX_FAILED", error);
    return NextResponse.json({ error: "CLIENT_INDEX_FAILED" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireSalesScope("sales_client_manage");
    const body = await request.json().catch(() => null) as PendingBinaClientInput | null;
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "INVALID_PAYLOAD" }, { status: 400 });
    }
    const client = await createPendingBinaClient(user, body);
    return NextResponse.json({ client }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message === "SALES_UNAUTHORIZED") {
      return NextResponse.json({ error: "SALES_UNAUTHORIZED" }, { status: 401 });
    }
    if (error instanceof Error && error.message === "SALES_FORBIDDEN") {
      return NextResponse.json({ error: "SALES_FORBIDDEN" }, { status: 403 });
    }
    if (error instanceof BinaClientValidationError) {
      // CLIENT_ALREADY_EXISTS (409) and CLIENT_SIMILAR_EXISTS (400) name the existing customer and its owner.
      return NextResponse.json(
        {
          error: error.code,
          ...(error.existingClient ? { existingClient: error.existingClient } : {}),
          ...(error.similarClients ? { similarClients: error.similarClients } : {}),
        },
        { status: error.code === "CLIENT_ALREADY_EXISTS" ? 409 : 400 },
      );
    }
    return NextResponse.json({ error: "CLIENT_CREATE_FAILED" }, { status: 500 });
  }
}
