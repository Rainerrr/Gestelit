import { NextResponse } from "next/server";
import { requireSalesScope } from "@/lib/auth/sales-session";
import { createSalesQuote, fetchSalesQuotesForUser, SalesQuoteValidationError } from "@/lib/data/sales-quotes";
import { salesErrorResponse } from "@/lib/sales/route-error";

export const dynamic = "force-dynamic";

/** The signed-in rep's quotes: ?clientRef= limits to one customer (managers see all reps' quotes for it). */
export async function GET(request: Request) {
  try {
    const user = await requireSalesScope("sales_personal_view");
    const clientRef = new URL(request.url).searchParams.get("clientRef");
    return NextResponse.json(await fetchSalesQuotesForUser({
      salesUserId: user.id,
      clientRef: clientRef && clientRef.length <= 100 ? clientRef : null,
      canViewTeam: user.scopes.includes("sales_team_view"),
    }), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return salesErrorResponse(error, "SALES_QUOTES_FAILED");
  }
}

/** "הצעה חדשה": the customer must be assigned to the rep. */
export async function POST(request: Request) {
  try {
    const user = await requireSalesScope("sales_activity_write");
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") return NextResponse.json({ error: "INVALID_PAYLOAD" }, { status: 400 });
    return NextResponse.json({ quote: await createSalesQuote(user, body) }, { status: 201 });
  } catch (error) {
    if (error instanceof SalesQuoteValidationError) return NextResponse.json({ error: error.message }, { status: 400 });
    return salesErrorResponse(error, "SALES_QUOTE_CREATE_FAILED");
  }
}
