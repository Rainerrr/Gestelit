import { NextResponse } from "next/server";
import { createErrorResponse } from "@/lib/auth/permissions";
import { requireHrUser } from "@/lib/auth/hr-route";
import { assertSameOrigin } from "@/lib/auth/portal-session";
import { correctAppClockOut } from "@/lib/data/attendance";
import { parseClockOutCorrection } from "@/lib/labor/clock-in-correction";

export const dynamic = "force-dynamic";

const KNOWN = ["CLOCK_OUT_NO_CLOCK_IN", "CLOCK_OUT_BEFORE_CLOCK_IN", "CLOCK_OUT_IN_FUTURE"];

/** HR only: set a worker's in-app clock-out for one day (admin spec §5.18). Audited on the row. */
export async function PUT(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireHrUser(request);
    const parsed = parseClockOutCorrection(await request.json().catch(() => null));
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const clockOutAt = await correctAppClockOut(parsed.value, user.id);
    return NextResponse.json({ clockOutAt });
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (KNOWN.includes(code)) return NextResponse.json({ error: code }, { status: 400 });
    return createErrorResponse(error);
  }
}
