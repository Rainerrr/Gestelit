import { NextResponse } from "next/server";
import { requireSalesAdmin, salesRouteError } from "../_route-utils";
import { checkInMemoryRateLimit } from "@/lib/ai/rate-limit";
import { summarizeSalesActivityNote } from "@/lib/data/sales-ai";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const auth = await requireSalesAdmin(request);
    const rate = checkInMemoryRateLimit(`sales-summary:${auth.user.id}`);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: "RATE_LIMITED", resetAt: new Date(rate.resetAt).toISOString() },
        {
          status: 429,
          headers: {
            "Retry-After": String(Math.max(1, Math.ceil((rate.resetAt - Date.now()) / 1000))),
            "X-RateLimit-Limit": String(rate.limit),
            "X-RateLimit-Remaining": "0",
          },
        },
      );
    }

    const body = await request.json().catch(() => null);
    return NextResponse.json(await summarizeSalesActivityNote({
      rawNote: body?.rawNote,
      eventType: body?.eventType,
      customerName: body?.customerName,
      salesperson: body?.salesperson,
    }));
  } catch (error) {
    return salesRouteError(error, "SALES_SUMMARY_AI_FAILED");
  }
}
