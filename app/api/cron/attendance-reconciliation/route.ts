import { NextResponse } from "next/server";
import { cronAuthState } from "@/lib/auth/cron-auth";
import { reconcileAttendance } from "@/lib/data/attendance-reconciliation";
import { israelDateOf } from "@/lib/labor/labor-math";

export const dynamic = "force-dynamic";

/** Daily: reconcile the previous Israel day (and the one before, to pick up late imports). */
export async function GET(request: Request) {
  const auth = cronAuthState(request);
  if (auth === "disabled") return NextResponse.json({ enabled: false }, { status: 404 });
  if (auth === "unauthorized") return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  try {
    const now = new Date();
    const to = israelDateOf(new Date(now.getTime() - 86400000));
    const from = israelDateOf(new Date(now.getTime() - 2 * 86400000));
    const result = await reconcileAttendance({ from, to }, { notify: true, now });
    return NextResponse.json({
      ok: true,
      range: { from, to },
      checked: result.rows.length,
      notified: result.notified,
      notifyFailed: result.notifyFailed,
    });
  } catch (error) {
    console.error("[cron/attendance-reconciliation]", error);
    return NextResponse.json({ ok: false, error: "RECONCILIATION_FAILED" }, { status: 500 });
  }
}
