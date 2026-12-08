import { NextResponse } from "next/server";
import { createErrorResponse } from "@/lib/auth/permissions";
import { requireHrUser } from "@/lib/auth/hr-route";
import { assertSameOrigin } from "@/lib/auth/portal-session";
import { reconcileAttendance } from "@/lib/data/attendance-reconciliation";
import { parseLaborRange } from "@/lib/labor/labor-math";

export const dynamic = "force-dynamic";

/** HR only: run the reconciliation now for a range; alerts fire for finished days above the alert threshold. */
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    await requireHrUser(request);
    const body = (await request.json().catch(() => ({}))) as { from?: string; to?: string };
    const range = parseLaborRange(body.from ?? null, body.to ?? null);
    if (!range) return NextResponse.json({ error: "INVALID_RANGE" }, { status: 400 });
    const result = await reconcileAttendance(range, { notify: true });
    return NextResponse.json({
      range,
      checked: result.rows.length,
      alerts: result.rows.filter((r) => r.status === "alert").length,
      notified: result.notified,
      notifyFailed: result.notifyFailed,
    });
  } catch (error) {
    if (error instanceof Error && error.message === "ORIGIN_FORBIDDEN")
      return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
    return createErrorResponse(error);
  }
}
