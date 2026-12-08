import { NextResponse } from "next/server";
import { createErrorResponse } from "@/lib/auth/permissions";
import { requireHrUser } from "@/lib/auth/hr-route";
import { assertSameOrigin } from "@/lib/auth/portal-session";
import { fetchHrSettings, updateHrSettings } from "@/lib/data/attendance";
import { validateThresholds } from "@/lib/labor/labor-math";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requireHrUser(request);
    return NextResponse.json({ settings: await fetchHrSettings() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return createErrorResponse(error);
  }
}

export async function PUT(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireHrUser(request);
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return NextResponse.json({ error: "INVALID_PAYLOAD" }, { status: 400 });
    const parsed = validateThresholds({ ignorePct: body.ignorePct, alertPct: body.alertPct, lowOutputPct: body.lowOutputPct });
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    return NextResponse.json({ settings: await updateHrSettings(parsed.value, user.id) });
  } catch (error) {
    if (error instanceof Error && error.message === "ORIGIN_FORBIDDEN")
      return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
    return createErrorResponse(error);
  }
}
