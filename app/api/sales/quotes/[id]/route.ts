import { NextResponse } from "next/server";
import { requireSalesScope } from "@/lib/auth/sales-session";
import { parseSalesQuoteAction, SalesQuoteValidationError, updateSalesQuoteForUser } from "@/lib/data/sales-quotes";
import { salesErrorResponse } from "@/lib/sales/route-error";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One-tap status: { action: "won" | "lost" | "snooze" | "reopen", reason? }. The owning rep, or any manager. */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireSalesScope("sales_activity_write");
    const { id } = await context.params;
    if (!UUID.test(id)) return NextResponse.json({ error: "SALES_QUOTE_NOT_FOUND" }, { status: 404 });
    const action = parseSalesQuoteAction(await request.json().catch(() => null));
    return NextResponse.json({ quote: await updateSalesQuoteForUser(user.id, id, action, new Date(), {
      canViewTeam: user.scopes.includes("sales_team_view"),
    }) });
  } catch (error) {
    if (error instanceof SalesQuoteValidationError) return NextResponse.json({ error: error.message }, { status: 400 });
    return salesErrorResponse(error, "SALES_QUOTE_UPDATE_FAILED");
  }
}
