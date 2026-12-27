import { NextResponse } from "next/server";
import { requireSalesScope } from "@/lib/auth/sales-session";
import { searchBinaQuotes } from "@/lib/data/bina-quote-library";
import { salesErrorResponse } from "@/lib/sales/route-error";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const user = await requireSalesScope("sales_personal_view");
    const result = await searchBinaQuotes(Object.fromEntries(new URL(request.url).searchParams), {
      id: user.id,
      team: user.is_admin,
    });
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return salesErrorResponse(error, "SALES_QUOTE_HISTORY_FAILED");
  }
}
