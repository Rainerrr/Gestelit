import { NextResponse } from "next/server";
import { requireSalesScope } from "@/lib/auth/sales-session";
import { updateSalesActivityForUser } from "@/lib/data/sales-log";
import type { SalesActivityInput } from "@/lib/data/sales-log";
import { resolveSalesNotificationsForRef, runSalesFollowUpReminders } from "@/lib/data/sales-notifications";
import { OPEN_FOLLOW_UP_STATUSES } from "@/lib/sales/followup-reminders";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const user = await requireSalesScope("sales_activity_write");
    const { id } = await context.params;
    const body = await request.json().catch(() => null) as Partial<SalesActivityInput> | null;
    if (!body) {
      return NextResponse.json({ error: "INVALID_PAYLOAD" }, { status: 400 });
    }
    const activity = await updateSalesActivityForUser(user.id, id, body);
    // "בוצע" (or won/lost, or a new date) clears the follow-up from the bell.
    const stillOpen = (OPEN_FOLLOW_UP_STATUSES as readonly string[]).includes(activity.status) && Boolean(activity.next_action_date);
    if (!stillOpen || body.next_action_date !== undefined) {
      await resolveSalesNotificationsForRef("activity", id)
        .then(() => (stillOpen ? runSalesFollowUpReminders({ salesUserId: user.id }) : null))
        .catch((error) => console.error("SALES_FOLLOW_UP_REMINDER_FAILED", error));
    }
    return NextResponse.json({ activity });
  } catch (error) {
    const message = error instanceof Error ? error.message : "SALES_ACTIVITY_UPDATE_FAILED";
    const status = message === "SALES_UNAUTHORIZED" ? 401 : message === "SALES_FORBIDDEN" ? 403 : message.endsWith("_NOT_FOUND") ? 404 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
