import { NextResponse } from "next/server";
import { cronAuthState } from "@/lib/auth/cron-auth";
import { upsertConnecteamEntries } from "@/lib/data/attendance";
import {
  ConnecteamNotImplementedError,
  getConnecteamSource,
} from "@/lib/integrations/connecteam";

export const dynamic = "force-dynamic";

/**
 * Pull Connecteam clock in/out into worker_attendance(source='connecteam'), upserting by external_id.
 * Disabled unless CONNECTEAM_API_KEY (and CRON_SECRET) are set. The HTTP adapter is not written
 * until the pilot's API documentation is available, so an enabled run answers 501.
 */
export async function GET(request: Request) {
  const source = getConnecteamSource();
  if (!source) return NextResponse.json({ enabled: false }, { status: 404 });
  const auth = cronAuthState(request);
  if (auth === "disabled") return NextResponse.json({ enabled: false }, { status: 404 });
  if (auth === "unauthorized") return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  try {
    const to = new Date();
    const from = new Date(to.getTime() - 2 * 86400000);
    const entries = await source.fetchClockEntries({ from: from.toISOString(), to: to.toISOString() });
    const result = await upsertConnecteamEntries(entries);
    return NextResponse.json({ ok: true, fetched: entries.length, ...result });
  } catch (error) {
    if (error instanceof ConnecteamNotImplementedError)
      return NextResponse.json({ ok: false, error: "ADAPTER_NOT_IMPLEMENTED" }, { status: 501 });
    console.error("[cron/connecteam-sync]", error);
    return NextResponse.json({ ok: false, error: "SYNC_FAILED" }, { status: 500 });
  }
}
