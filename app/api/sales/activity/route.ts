import { SimilarActivityError } from "@/lib/data/sales-similar";
import { NextResponse } from "next/server";
import { requireSalesScope } from "@/lib/auth/sales-session";
import {
  createSalesActivityAttachment,
  createSalesActivityForUser,
  fetchSalesUserActivities,
  fetchSalesUserSummary,
  type SalesActivityInput,
} from "@/lib/data/sales-log";
import { uploadSalesAttachmentToStorage, validateSalesAttachment } from "@/lib/utils/storage";
import { normalizeSalesInteger, normalizeSalesText, SalesValidationError } from "@/lib/data/sales-log-utils";
import { applySalesQuickOutcome } from "@/lib/sales/quick-outcomes";
import { salesListParams } from "@/app/api/admin/sales-daily-log/_route-utils";
import { resolveSalesNotificationsForRef, runSalesFollowUpReminders } from "@/lib/data/sales-notifications";
import { israelDate } from "@/lib/sales/dates";

export const dynamic = "force-dynamic";

function formText(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function formNumberOrNull(formData: FormData, key: string) {
  const value = formText(formData, key);
  return value ? value : null;
}

function formBooleanOrNull(formData: FormData, key: string) {
  const value = formText(formData, key);
  if (value === "true") return true;
  if (value === "false") return false;
  return null;
}

function formJsonRecord(formData: FormData, key: string) {
  const value = formText(formData, key);
  if (!value) {
    return {};
  }
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function formPayload(formData: FormData): Omit<SalesActivityInput, "salesperson" | "sales_user_id" | "portal_submitted_at"> {
  // B1 "דיווח מהיר": a preset fills type, status, contact_occurred and an empty note before the usual defaults.
  const quick = applySalesQuickOutcome({
    event_type: formText(formData, "event_type"),
    status: formText(formData, "status"),
    contact_occurred: formBooleanOrNull(formData, "contact_occurred"),
    raw_note: formText(formData, "raw_note"),
  }, formText(formData, "quick_outcome") || formText(formData, "outcome")); // "outcome" = the UI's name for the same key
  return {
    event_type: quick.event_type as SalesActivityInput["event_type"],
    event_at: formText(formData, "event_at") || null,
    customer_name: formText(formData, "customer_name"),
    customer_code: normalizeSalesInteger(formText(formData, "customer_code")),
    local_client_id: formText(formData, "local_client_id") || null,
    contact_person: formText(formData, "contact_person"),
    contact_occurred: quick.contact_occurred,
    contact_reason: formText(formData, "contact_reason"),
    raw_note: quick.raw_note,
    ai_summary: formText(formData, "ai_summary"),
    ai_next_action: formText(formData, "ai_next_action"),
    next_action_date: formText(formData, "next_action_date"),
    estimated_revenue: formNumberOrNull(formData, "estimated_revenue"),
    actual_revenue: formNumberOrNull(formData, "actual_revenue"),
    currency: formText(formData, "currency") || "ILS",
    status: (quick.status || "open") as SalesActivityInput["status"],
    source: (formText(formData, "source") || "manual") as SalesActivityInput["source"],
    metadata: {
      ...formJsonRecord(formData, "metadata"),
      portalComment: normalizeSalesText(formText(formData, "portal_comment"), 1000),
      ...(quick.quick_outcome ? { quickOutcome: quick.quick_outcome } : {}),
    },
  };
}

const CREATE_BAD_REQUEST = new Set([
  "INVALID_FILE_TYPE", "FILE_TOO_LARGE", "SALES_CLIENT_SELECTION_REQUIRED", "SALES_CLIENT_IDENTITY_INVALID",
  "SALES_QUICK_OUTCOME_INVALID",
]);

/** Error code -> HTTP status for POST. Validation codes are returned as they are; anything else is a 500. */
function createErrorResponse(error: unknown) {
  if (error instanceof SimilarActivityError) {
    return NextResponse.json({ error: error.message, previous: error.previous }, { status: 409 });
  }
  const message = error instanceof Error ? error.message : "SALES_ACTIVITY_CREATE_FAILED";
  if (message === "SALES_UNAUTHORIZED") return NextResponse.json({ error: message }, { status: 401 });
  if (message === "SALES_FORBIDDEN") return NextResponse.json({ error: message }, { status: 403 });
  if (message === "SALES_CLIENT_NOT_FOUND" || message === "SALES_RESOLVES_ACTIVITY_NOT_FOUND") {
    return NextResponse.json({ error: message }, { status: 404 });
  }
  if (error instanceof SalesValidationError || CREATE_BAD_REQUEST.has(message)) {
    return NextResponse.json({ error: message }, { status: 400 });
  }
  console.error("SALES_ACTIVITY_CREATE_FAILED", error);
  return NextResponse.json({ error: "SALES_ACTIVITY_CREATE_FAILED" }, { status: 500 });
}

export async function GET(request: Request) {
  try {
    const user = await requireSalesScope("sales_personal_view");
    const [activities, summary] = await Promise.all([
      fetchSalesUserActivities(user.id, salesListParams(request)),
      fetchSalesUserSummary(user.id),
    ]);
    return NextResponse.json({ user, ...activities, summary });
  } catch (error) {
    if (error instanceof Error && error.message === "SALES_UNAUTHORIZED") {
      return NextResponse.json({ error: "SALES_UNAUTHORIZED" }, { status: 401 });
    }
    if (error instanceof Error && error.message === "SALES_FORBIDDEN") {
      return NextResponse.json({ error: "SALES_FORBIDDEN" }, { status: 403 });
    }
    console.error("SALES_ACTIVITIES_FAILED", error);
    return NextResponse.json({ error: "SALES_ACTIVITIES_FAILED" }, { status: 503 });
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireSalesScope("sales_activity_write");
    const formData = await request.formData().catch(() => null);
    if (!formData) {
      return NextResponse.json({ error: "INVALID_PAYLOAD" }, { status: 400 });
    }

    const allFiles = formData
      .getAll("attachments")
      .filter((item): item is File => item instanceof File && item.size > 0);
    if (allFiles.length > 5) {
      return NextResponse.json({ error: "TOO_MANY_ATTACHMENTS" }, { status: 400 });
    }
    allFiles.forEach(validateSalesAttachment);
    const totalBytes = allFiles.reduce((sum, file) => sum + file.size, 0);
    if (totalBytes > 25 * 1024 * 1024) {
      return NextResponse.json({ error: "ATTACHMENTS_TOTAL_TOO_LARGE" }, { status: 400 });
    }
    const files = allFiles;

    // "דווח" on a follow-up task: the follow-up is closed in the same transaction as the new report.
    const resolvesActivityId = formText(formData, "resolves_activity_id").trim() || null;
    const activity = await createSalesActivityForUser(user, formPayload(formData), {
      resolvesActivityId, team: user.scopes.includes("sales_team_view"),
      confirmedId: formText(formData, "confirmed_similar_id") || null,
    });
    const attachments = [];

    // The activity (and any resolved follow-up) is already committed. Retrying
    // the whole form on a storage failure would create a second activity.
    const failedAttachments: string[] = [];
    for (const file of files) {
      try {
        const uploaded = await uploadSalesAttachmentToStorage(file, {
          pathPrefix: `${user.id}/${activity.id}`,
        });
        attachments.push(await createSalesActivityAttachment({
          salesActivityId: activity.id,
          salesUserId: user.id,
          fileName: file.name,
          fileType: file.type,
          fileSize: file.size,
          storageBucket: "sales-activity-attachments",
          storagePath: uploaded.path,
          publicUrl: uploaded.publicUrl,
        }));
      } catch {
        failedAttachments.push(file.name);
        console.error("SALES_ACTIVITY_ATTACHMENT_FAILED", { activityId: activity.id });
      }
    }

    // A follow-up dated today or earlier shows on the bell immediately, not only after the morning cron.
    if (activity.next_action_date && activity.next_action_date <= israelDate()) {
      await runSalesFollowUpReminders({ salesUserId: user.id }).catch((error) => console.error("SALES_FOLLOW_UP_REMINDER_FAILED", error));
    }

    if (resolvesActivityId) {
      await resolveSalesNotificationsForRef("activity", resolvesActivityId).catch((error) => console.error("SALES_FOLLOW_UP_REMINDER_FAILED", error));
    }

    return NextResponse.json({
      activity: { ...activity, attachments },
      ...(failedAttachments.length ? { failedAttachments } : {}),
      ...(resolvesActivityId ? { resolved: { id: resolvesActivityId } } : {}),
    }, { status: 201 });
  } catch (error) {
    return createErrorResponse(error);
  }
}
