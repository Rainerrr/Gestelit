import { NextResponse } from "next/server";
import { fetchBinaFinanceDetail } from "@/lib/data/bina";
import { cachedBina } from "@/lib/server/bina-cache";
import { requireBinaAdmin, routeError } from "../../_route-utils";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ binaId: string }> },
) {
  try {
    await requireBinaAdmin(request);
    const { binaId } = await params;
    const url = new URL(request.url);
    const id = decodeURIComponent(binaId);
    const kind = url.searchParams.get("kind");
    return NextResponse.json(await cachedBina("finance-detail", { id, kind }, () => fetchBinaFinanceDetail(id, kind)));
  } catch (error) {
    return routeError(error, "BINA_FINANCE_DETAIL_FAILED");
  }
}
