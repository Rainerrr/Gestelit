import { NextResponse } from "next/server";
import { createErrorResponse } from "@/lib/auth/permissions";
import { requireHrUser } from "@/lib/auth/hr-route";
import { assertSameOrigin } from "@/lib/auth/portal-session";
import { correctAppClockIn } from "@/lib/data/attendance";
import { parseClockInCorrection } from "@/lib/labor/clock-in-correction";

export const dynamic = "force-dynamic";

/** HR only: replace (or add) a worker's in-app clock-in for one day. Audited on the row. */
export async function PUT(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireHrUser(request);
    const parsed = parseClockInCorrection(await request.json().catch(() => null));
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const clockInAt = await correctAppClockIn(parsed.value, user.id);
    return NextResponse.json({ clockInAt });
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (["CLOCK_IN_NOTE_REQUIRED", "CLOCK_IN_IN_FUTURE", "CLOCK_IN_AFTER_CLOCK_OUT", "WORKER_NOT_FOUND", "INVALID_CLOCK_IN"].includes(code))
      return NextResponse.json({ error: code }, { status: 400 });
    return createErrorResponse(error);
  }
}
