import { NextResponse } from "next/server";
import { requireSalesScope } from "@/lib/auth/sales-session";
import { readSalesClientProfile, warmSalesClientPage } from "@/lib/server/sales-client-reads";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ clientRef: string }>;
};

export async function GET(request: Request, context: RouteContext) {
  try {
    const [user, { clientRef }] = await Promise.all([
      requireSalesScope("sales_personal_view"),
      context.params,
    ]);
    const params = new URL(request.url).searchParams;
    // Cached per viewer, client and parameters (lib/server/sales-client-reads.ts); every app write drops it.
    const profile = await readSalesClientProfile(user, clientRef, params);
    // The page's first history page: get its jobs and quotes ready (they are asked for right after this answer).
    if (Number(params.get("offset") ?? 0) === 0 && Number(params.get("limit") ?? 30) >= 10) warmSalesClientPage(user, clientRef, profile);
    return NextResponse.json(profile);
  } catch (error) {
    const code = error instanceof Error ? error.message : "SALES_CLIENT_PROFILE_FAILED";
    if (code === "SALES_UNAUTHORIZED") {
      return NextResponse.json({ error: code }, { status: 401 });
    }
    if (code === "SALES_CLIENT_NOT_FOUND") {
      return NextResponse.json({ error: code }, { status: 404 });
    }
    if (code === "SALES_CLIENT_FORBIDDEN" || code === "SALES_FORBIDDEN") {
      return NextResponse.json({ error: "SALES_FORBIDDEN" }, { status: 403 });
    }
    console.error("SALES_CLIENT_PROFILE_FAILED", error);
    return NextResponse.json({ error: "SALES_CLIENT_PROFILE_FAILED" }, { status: 500 });
  }
}
