import { NextResponse } from "next/server";
import { createErrorResponse } from "@/lib/auth/permissions";
import { requireHrUser } from "@/lib/auth/hr-route";
import { assertSameOrigin } from "@/lib/auth/portal-session";
import { fetchHourlyRates, setHourlyRate } from "@/lib/data/attendance";
import { israelDateOf, pickRate } from "@/lib/labor/labor-math";
import { createServiceSupabase } from "@/lib/supabase/client";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** HR only: active workers with their current hourly rate and external HR id. */
export async function GET(request: Request) {
  try {
    await requireHrUser(request);
    const { data, error } = await createServiceSupabase()
      .from("workers")
      .select("id,full_name,worker_code,department,external_hr_id")
      .eq("is_active", true)
      .order("full_name");
    if (error) throw new Error("WORKERS_UNAVAILABLE");
    const rates = await fetchHourlyRates();
    const today = israelDateOf(new Date());
    const workers = (data ?? []).map((w) => {
      const own = rates.filter((r) => r.workerId === w.id);
      return {
        id: w.id,
        fullName: w.full_name,
        workerCode: w.worker_code,
        department: w.department,
        externalHrId: w.external_hr_id,
        hourlyRate: pickRate(own, w.id, today),
        rateHistory: own.map((r) => ({ hourlyRate: r.hourlyRate, effectiveFrom: r.effectiveFrom })),
      };
    });
    return NextResponse.json({ workers }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return createErrorResponse(error);
  }
}

/** HR only: set an effective-dated hourly rate and/or the external HR id of a worker. */
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireHrUser(request);
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const workerId = typeof body?.workerId === "string" ? body.workerId : "";
    if (!UUID.test(workerId)) return NextResponse.json({ error: "INVALID_WORKER" }, { status: 400 });

    if (body?.externalHrId !== undefined) {
      const raw = body.externalHrId === null ? null : String(body.externalHrId).trim();
      const externalHrId = raw ? raw.slice(0, 80) : null;
      const { error } = await createServiceSupabase().from("workers").update({ external_hr_id: externalHrId }).eq("id", workerId);
      if (error) {
        const conflict = error.code === "23505";
        return NextResponse.json({ error: conflict ? "EXTERNAL_ID_TAKEN" : "SAVE_FAILED" }, { status: conflict ? 409 : 500 });
      }
    }

    if (body?.hourlyRate !== undefined) {
      const hourlyRate = Number(body.hourlyRate);
      const effectiveFrom = typeof body.effectiveFrom === "string" ? body.effectiveFrom : israelDateOf(new Date());
      if (!Number.isFinite(hourlyRate) || hourlyRate < 0 || hourlyRate >= 10000)
        return NextResponse.json({ error: "INVALID_RATE" }, { status: 400 });
      if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom)) return NextResponse.json({ error: "INVALID_DATE" }, { status: 400 });
      await setHourlyRate({ workerId, hourlyRate: Math.round(hourlyRate * 100) / 100, effectiveFrom }, user.id);
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof Error && error.message === "ORIGIN_FORBIDDEN")
      return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
    return createErrorResponse(error);
  }
}
