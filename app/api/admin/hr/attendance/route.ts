import { NextResponse } from "next/server";
import { createErrorResponse } from "@/lib/auth/permissions";
import { requireHrUser } from "@/lib/auth/hr-route";
import { fetchHrSettings } from "@/lib/data/attendance";
import { fetchWorkerDays } from "@/lib/data/attendance-reconciliation";
import { parseLaborRange } from "@/lib/labor/labor-math";
import { buildReconciliation } from "@/lib/labor/reconciliation";
import { createServiceSupabase } from "@/lib/supabase/client";

export const dynamic = "force-dynamic";

/** HR only: gross vs time in station per worker-day, with deviation status at the current thresholds. */
export async function GET(request: Request) {
  try {
    await requireHrUser(request);
    const url = new URL(request.url);
    const range = parseLaborRange(url.searchParams.get("from"), url.searchParams.get("to"));
    if (!range) return NextResponse.json({ error: "INVALID_RANGE" }, { status: 400 });
    const [settings, days, stored] = await Promise.all([
      fetchHrSettings(),
      fetchWorkerDays(range),
      createServiceSupabase()
        .from("attendance_reconciliations")
        .select("worker_id,work_date,notified_at,reconciled_at")
        .gte("work_date", range.from)
        .lte("work_date", range.to),
    ]);
    if (stored.error) throw new Error("RECONCILIATION_UNAVAILABLE");
    const storedMap = new Map((stored.data ?? []).map((r) => [`${r.worker_id}|${r.work_date}`, r]));
    const recon = buildReconciliation(days, { ignorePct: settings.ignorePct, alertPct: settings.alertPct });
    const rows = days.map((day, i) => {
      const saved = storedMap.get(`${day.worker_id}|${day.work_date}`);
      return {
        ...day,
        deviation_pct: recon[i].deviation_pct,
        status: recon[i].status,
        notified_at: saved?.notified_at ?? null,
        reconciled_at: saved?.reconciled_at ?? null,
      };
    });
    return NextResponse.json({ range, settings, rows }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return createErrorResponse(error);
  }
}
