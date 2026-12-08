import { randomInt, randomUUID } from "node:crypto";
import { createServiceSupabase } from "@/lib/supabase/client";
import { createNotification } from "@/lib/data/notifications";
import { HR_PORTAL_ROLES } from "@/lib/auth/hr-access";
import { prepareComplaintImage } from "@/lib/complaints/image-metadata";
import type { ComplaintFilters } from "@/lib/complaints/filters";
import {
  buildComplaintInsertRow,
  complaintCategoryLabels,
  generatePublicRef,
  isComplaintStatus,
  type ComplaintAction,
  type ComplaintEventRecord,
  type ComplaintRecord,
  type ComplaintStatus,
  type ComplaintSubmission,
} from "@/lib/complaints/rules";

// Service role only. Never log complaint content or identity here: errors are
// reported by code only.

export const COMPLAINT_ATTACHMENT_BUCKET = "employee-complaint-attachments";

const LIST_COLUMNS =
  "id,public_ref,category,is_anonymous,status,received_by,assigned_to,received_at,resolved_at,created_at,updated_at,attachment_path";
const FULL_COLUMNS =
  "id,public_ref,category,description,is_anonymous,worker_id,contact_name,contact_phone,worker_code_entered,attachment_path,status,received_by,assigned_to,received_at,resolved_at,resolution_note,created_at,updated_at";
const EVENT_COLUMNS =
  "id,complaint_id,event_type,actor_id,from_status,to_status,note,details,at";

export type ComplaintListItem = Pick<
  ComplaintRecord,
  | "id"
  | "public_ref"
  | "category"
  | "is_anonymous"
  | "status"
  | "received_by"
  | "assigned_to"
  | "received_at"
  | "resolved_at"
  | "created_at"
  | "updated_at"
  | "attachment_path"
>;

export type ComplaintEventRow = ComplaintEventRecord & {
  id: string;
  complaint_id: string;
};

async function findWorkerIdByCode(code: string) {
  const { data, error } = await createServiceSupabase()
    .from("workers")
    .select("id")
    .eq("worker_code", code)
    .limit(1)
    .maybeSingle();
  if (error) throw new Error("WORKER_LOOKUP_FAILED");
  return (data?.id as string | undefined) ?? null;
}

async function uploadComplaintPhoto(photo: Uint8Array) {
  const prepared = prepareComplaintImage(photo);
  const now = new Date();
  const path = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}/${randomUUID()}.${prepared.extension}`;
  const { error } = await createServiceSupabase()
    .storage.from(COMPLAINT_ATTACHMENT_BUCKET)
    .upload(path, Buffer.from(prepared.bytes), {
      contentType: prepared.contentType,
      upsert: false,
    });
  if (error) throw new Error("UPLOAD_FAILED");
  return path;
}

/** Stores a validated submission. Anonymous submissions never look up a worker. */
export async function createComplaint(
  value: ComplaintSubmission,
  photo: Uint8Array | null,
): Promise<{ id: string; publicRef: string }> {
  const matchedWorkerId =
    !value.isAnonymous && value.workerCode
      ? await findWorkerIdByCode(value.workerCode)
      : null;
  const attachmentPath = photo ? await uploadComplaintPhoto(photo) : null;
  const db = createServiceSupabase();
  try {
    for (let attempt = 0; attempt < 5; attempt++) {
      const row = buildComplaintInsertRow(value, {
        publicRef: generatePublicRef((max) => randomInt(max)),
        matchedWorkerId,
        attachmentPath,
      });
      const { data, error } = await db
        .from("employee_complaints")
        .insert(row)
        .select("id,public_ref")
        .single();
      if (!error && data) return { id: data.id, publicRef: data.public_ref };
      if (error?.code !== "23505") throw new Error("COMPLAINT_SAVE_FAILED");
    }
    throw new Error("COMPLAINT_SAVE_FAILED");
  } catch (error) {
    if (attachmentPath)
      await db.storage
        .from(COMPLAINT_ATTACHMENT_BUCKET)
        .remove([attachmentPath])
        .catch(() => undefined);
    throw error;
  }
}

/**
 * Admin notification for a new case. Carries the reference and topic only —
 * never the description or the filer's identity. Requires the notification
 * type "employee_complaint_new" in the notifications CHECK; a failure here
 * never fails the submission.
 */
export async function notifyNewComplaint(complaint: {
  id: string;
  publicRef: string;
  category: keyof typeof complaintCategoryLabels;
}) {
  try {
    await createNotification({
      notification_type: "employee_complaint_new",
      title: "תלונת עובד חדשה",
      message: `התקבלה פנייה ${complaint.publicRef} בנושא ${complaintCategoryLabels[complaint.category]}. הפרטים במסך תלונות עובדים.`,
      action_type: "view_complaints",
      action_payload: { complaintId: complaint.id, href: "/admin/hr/complaints" },
    });
    return true;
  } catch {
    return false;
  }
}

/** Status only, for the public status page. */
export async function fetchComplaintPublicStatus(
  publicRef: string,
): Promise<ComplaintStatus | null> {
  const { data, error } = await createServiceSupabase()
    .from("employee_complaints")
    .select("status")
    .eq("public_ref", publicRef)
    .maybeSingle();
  if (error) throw new Error("COMPLAINT_STATUS_UNAVAILABLE");
  return data && isComplaintStatus(data.status) ? data.status : null;
}

const applyFilters = <
  Q extends {
    eq: (column: string, value: string) => Q;
    gte: (column: string, value: string) => Q;
    lt: (column: string, value: string) => Q;
  },
>(
  query: Q,
  filters: ComplaintFilters,
) => {
  let q = query;
  if (filters.status) q = q.eq("status", filters.status);
  if (filters.category) q = q.eq("category", filters.category);
  if (filters.fromIso) q = q.gte("created_at", filters.fromIso);
  if (filters.toIso) q = q.lt("created_at", filters.toIso);
  return q;
};

export async function listComplaints(
  filters: ComplaintFilters,
  limit = 500,
): Promise<ComplaintListItem[]> {
  const query = createServiceSupabase()
    .from("employee_complaints")
    .select(LIST_COLUMNS)
    .order("created_at", { ascending: false })
    .limit(limit);
  const { data, error } = await applyFilters(query, filters);
  if (error) throw new Error("COMPLAINTS_UNAVAILABLE");
  return (data ?? []) as unknown as ComplaintListItem[];
}

export async function fetchComplaintDetail(id: string) {
  const db = createServiceSupabase();
  const [complaint, events] = await Promise.all([
    db.from("employee_complaints").select(FULL_COLUMNS).eq("id", id).maybeSingle(),
    db
      .from("employee_complaint_events")
      .select(EVENT_COLUMNS)
      .eq("complaint_id", id)
      .order("at", { ascending: true }),
  ]);
  if (complaint.error || events.error) throw new Error("COMPLAINTS_UNAVAILABLE");
  if (!complaint.data) return null;
  return {
    complaint: complaint.data as unknown as ComplaintRecord,
    events: (events.data ?? []) as unknown as ComplaintEventRow[],
  };
}

export async function fetchComplaintsForExport(filters: ComplaintFilters) {
  const query = createServiceSupabase()
    .from("employee_complaints")
    .select(FULL_COLUMNS)
    .order("created_at", { ascending: false })
    .limit(5000);
  const { data, error } = await applyFilters(query, filters);
  if (error) throw new Error("COMPLAINTS_UNAVAILABLE");
  const complaints = (data ?? []) as unknown as ComplaintRecord[];
  const eventsByComplaint = new Map<string, ComplaintEventRow[]>();
  const ids = complaints.map((c) => c.id);
  for (let i = 0; i < ids.length; i += 200) {
    const { data: events, error: eventsError } = await createServiceSupabase()
      .from("employee_complaint_events")
      .select(EVENT_COLUMNS)
      .in("complaint_id", ids.slice(i, i + 200))
      .order("at", { ascending: true });
    if (eventsError) throw new Error("COMPLAINTS_UNAVAILABLE");
    for (const e of (events ?? []) as unknown as ComplaintEventRow[]) {
      const list = eventsByComplaint.get(e.complaint_id) ?? [];
      list.push(e);
      eventsByComplaint.set(e.complaint_id, list);
    }
  }
  return { complaints, eventsByComplaint };
}

export async function fetchPortalUserNames(ids: (string | null | undefined)[]) {
  const unique = [...new Set(ids.filter((id): id is string => !!id))];
  const names = new Map<string, string>();
  if (unique.length === 0) return names;
  const { data, error } = await createServiceSupabase()
    .from("sales_users")
    .select("id,full_name")
    .in("id", unique);
  if (error) throw new Error("USERS_UNAVAILABLE");
  for (const u of data ?? []) names.set(u.id, u.full_name);
  return names;
}

export async function fetchWorkerNames(ids: (string | null | undefined)[]) {
  const unique = [...new Set(ids.filter((id): id is string => !!id))];
  const names = new Map<string, string>();
  if (unique.length === 0) return names;
  const { data, error } = await createServiceSupabase()
    .from("workers")
    .select("id,full_name,worker_code")
    .in("id", unique);
  if (error) throw new Error("WORKERS_UNAVAILABLE");
  for (const w of data ?? []) names.set(w.id, `${w.full_name} (${w.worker_code})`);
  return names;
}

/** Active users who may handle HR cases (see canAccessHr). */
export async function listComplaintHandlers() {
  const { data, error } = await createServiceSupabase()
    .from("sales_users")
    .select("id,full_name")
    .eq("is_active", true)
    .in("portal_role", [...HR_PORTAL_ROLES])
    .order("full_name");
  if (error) throw new Error("USERS_UNAVAILABLE");
  return (data ?? []) as { id: string; full_name: string }[];
}

const KNOWN_ACTION_ERRORS = new Set([
  "INVALID_STATUS_TRANSITION",
  "RESOLUTION_NOTE_REQUIRED",
  "NOTE_REQUIRED",
  "NOTE_TOO_LONG",
  "ASSIGNEE_INVALID",
  "NOT_FOUND",
  "INVALID_ACTION",
  "FORBIDDEN",
]);

export class ComplaintActionError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "ComplaintActionError";
  }
}

export async function applyComplaintAction(
  complaintId: string,
  actorId: string,
  action: ComplaintAction,
) {
  if (action.action === "assign" && action.assignedTo) {
    const handlers = await listComplaintHandlers();
    if (!handlers.some((h) => h.id === action.assignedTo))
      throw new ComplaintActionError("ASSIGNEE_INVALID");
  }
  const { error } = await createServiceSupabase().rpc("update_employee_complaint", {
    p_complaint_id: complaintId,
    p_actor: actorId,
    p_action: action.action,
    p_to_status: action.action === "status" ? action.toStatus : null,
    p_assigned_to: action.action === "assign" ? action.assignedTo : null,
    p_note: "note" in action ? action.note : null,
  });
  if (error) {
    const code = error.message?.trim();
    if (code && KNOWN_ACTION_ERRORS.has(code)) throw new ComplaintActionError(code);
    throw new Error("COMPLAINT_UPDATE_FAILED");
  }
}

/** Short-lived link to a private complaint photo. */
export async function createComplaintAttachmentUrl(path: string) {
  const { data, error } = await createServiceSupabase()
    .storage.from(COMPLAINT_ATTACHMENT_BUCKET)
    .createSignedUrl(path, 60);
  if (error || !data?.signedUrl) throw new Error("ATTACHMENT_UNAVAILABLE");
  return data.signedUrl;
}
