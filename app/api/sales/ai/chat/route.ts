import { NextResponse } from "next/server";
import { requireSalesScope } from "@/lib/auth/sales-session";
import { checkInMemoryRateLimit } from "@/lib/ai/rate-limit";
import { runSalesChat } from "@/lib/data/sales-chat";
import { resolveSalesScope } from "@/lib/sales/scope";
import { isAiSessionId } from "@/lib/ai/http";

export const dynamic = "force-dynamic";

const MODEL_NOT_CONFIGURED = new Set(["OPENAI_API_KEY_MISSING", "OPENAI_MODEL_MISSING"]);

export async function POST(request: Request) {
  try {
    const user = await requireSalesScope("sales_ai_query");
    const rate = checkInMemoryRateLimit(`sales-chat:${user.id}`);
    if (!rate.allowed) {
      return NextResponse.json({ error: "SALES_AI_RATE_LIMITED" }, { status: 429 });
    }
    const body = await request.json().catch(() => null);
    const answer = await runSalesChat({
      message: typeof body?.message === "string" ? body.message : "",
      history: body?.history,
      signal: request.signal,
      context: body?.context,
      salesUserId: user.id,
      salesperson: user.full_name,
      canViewQuotes: user.scopes.includes("sales_personal_view"),
      canShowCalls: user.scopes.includes("sales_personal_view") && user.scopes.includes("sales_activity_write"),
      canViewTeam: user.is_admin,
      // Managers default to the whole team unless the screen asked for personal.
      requestedScope: resolveSalesScope(body?.scope, user.is_admin),
      dateFrom: typeof body?.dateFrom === "string" ? body.dateFrom : null,
      dateTo: typeof body?.dateTo === "string" ? body.dateTo : null,
      // Optional: continues this user's audited session (the answer returns sessionId).
      sessionId: isAiSessionId(body?.sessionId) ? body.sessionId : null,
    });
    return NextResponse.json(answer);
  } catch (error) {
    const code = error instanceof Error ? error.message : "SALES_AI_FAILED";
    // No model configured (e.g. a local stack without a key): a known outage, not a server crash.
    if (MODEL_NOT_CONFIGURED.has(code)) {
      return NextResponse.json({ error: "SALES_AI_UNAVAILABLE" }, { status: 503 });
    }
    const status = code === "SALES_UNAUTHORIZED"
      ? 401
      : code === "SALES_FORBIDDEN" ? 403
      : code === "SALES_AI_MESSAGE_REQUIRED" || code === "SALES_AI_REQUEST_BLOCKED" || code === "SALES_AI_INVALID_DATE_RANGE"
        ? 400
        : 500;
    if (status === 500) console.error("SALES_AI_FAILED", error);
    return NextResponse.json({ error: status === 500 ? "SALES_AI_FAILED" : code }, { status });
  }
}
