import { NextResponse } from "next/server";
import { requireSalesScope } from "@/lib/auth/sales-session";
import { listSalesNotifications, markSalesNotificationsRead, runSalesFollowUpReminders } from "@/lib/data/sales-notifications";
import { cachedFor } from "@/lib/server/memory-cache";
import { salesErrorResponse } from "@/lib/sales/route-error";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET() {
  try {
    const user = await requireSalesScope("sales_personal_view");
    // The reminders cron may not have run yet today (or at all on this server): make sure the
    // bell lists the follow-ups the page already shows as due/overdue. Idempotent (dedupe key),
    // throttled per rep, and never blocks the list.
    await cachedFor(`sales:follow-up-reminders:${user.id}`, 10 * 60 * 1000, () =>
      runSalesFollowUpReminders({ salesUserId: user.id })).catch(() => null);
    return NextResponse.json(await listSalesNotifications(user.id), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return salesErrorResponse(error, "SALES_NOTIFICATIONS_FAILED");
  }
}

/** Body: { ids?: string[] } — marks the given (or all open) notifications as read. */
export async function PATCH(request: Request) {
  try {
    const user = await requireSalesScope("sales_personal_view");
    const body = await request.json().catch(() => ({}));
    const ids = Array.isArray(body?.ids) ? body.ids.filter((id: unknown): id is string => typeof id === "string" && UUID.test(id)) : [];
    await markSalesNotificationsRead(user.id, ids);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return salesErrorResponse(error, "SALES_NOTIFICATIONS_FAILED");
  }
}
