import { NextResponse } from "next/server";
import { requireSalesScope } from "@/lib/auth/sales-session";
import { salesErrorResponse } from "@/lib/sales/route-error";
import { readSalesJobs } from "@/lib/server/sales-client-reads";

export const dynamic = "force-dynamic";

/** "איפה העבודה?" lookup: ?q=<customer name or pk"a> &customerCode= &open=0 &scope=personal|team */
export async function GET(request: Request) {
  try {
    const user = await requireSalesScope("sales_personal_view");
    // Cached per viewer and parameters (lib/server/sales-client-reads.ts).
    const result = await readSalesJobs(user, new URL(request.url).searchParams);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return salesErrorResponse(error, "SALES_JOBS_FAILED");
  }
}
