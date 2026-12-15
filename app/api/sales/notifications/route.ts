import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { requireSalesScope } from "@/lib/auth/sales-session";
import { listSalesNotifications, markSalesNotificationsRead, runSalesFollowUpReminders } from "@/lib/data/sales-notifications";
import { cachedFor } from "@/lib/server/memory-cache";
import { salesErrorResponse } from "@/lib/sales/route-error";
import { cachedAppRead } from "@/lib/server/app-cache";

export const dynamic = "force-dynamic";

/** Reps whose reminders have run at least once in this server process. */
const remindersRan = new Set<string>();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The bell's poll. The list is cached per rep (lib/server/app-cache.ts): every app write, including a new reminder,
 * a quote or activity change and "mark read", drops it at once, so a new notification is never held back by the
 * cache. An ETag lets an unchanged poll answer 304 without a body.
 */
export async function GET(request: Request) {
  try {
    const user = await requireSalesScope("sales_personal_view");
    // The reminders cron may not have run yet today (or at all on this server): make sure the
    // bell lists the follow-ups the page already shows as due/overdue. Idempotent (dedupe key),
    // throttled per rep. Only this rep's first poll on this server waits for it; later runs go in the
    // background (a reminder they add is a write, which drops the cached list, so the next poll shows it).
    const reminders = cachedFor(`sales:follow-up-reminders:${user.id}`, 10 * 60 * 1000, () =>
      runSalesFollowUpReminders({ salesUserId: user.id }).then(() => {
        remindersRan.add(user.id);
      })).catch(() => null);
    if (!remindersRan.has(user.id)) await reminders;
    const body = await cachedAppRead("sales-notifications", { u: user.id }, () => listSalesNotifications(user.id), { freshMs: 60_000 });
    const etag = `W/"${createHash("sha1").update(user.id).update(JSON.stringify(body)).digest("base64url")}"`;
    // private, no-cache: the browser may keep the body but must ask every time (If-None-Match).
    const headers = { ETag: etag, "Cache-Control": "private, no-cache" };
    if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
    return NextResponse.json(body, { headers });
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
