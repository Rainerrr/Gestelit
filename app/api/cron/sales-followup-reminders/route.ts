import { NextResponse } from "next/server";
import { isAuthorizedCronRequest } from "@/lib/auth/cron";
import { runSalesFollowUpReminders } from "@/lib/data/sales-notifications";

export const dynamic = "force-dynamic";

/**
 * Morning reminders to the sales bell: follow-ups due today or overdue.
 * Run once each morning by the Render cron job with Authorization: Bearer $CRON_SECRET.
 * Idempotent: a second run on the same day creates no new rows.
 */
async function handle(request: Request) {
  if (!isAuthorizedCronRequest(request)) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  try {
    const result = await runSalesFollowUpReminders();
    console.log("[sales-followup-reminders]", result);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    console.error("[sales-followup-reminders] failed", error);
    return NextResponse.json({ ok: false, error: "CRON_FAILED" }, { status: 500 });
  }
}

export const POST = handle;
export const GET = handle;
