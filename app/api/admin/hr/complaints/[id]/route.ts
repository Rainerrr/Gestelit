import { NextResponse } from "next/server";
import { requireHrAccess } from "@/lib/auth/hr-guard";
import { assertSameOrigin } from "@/lib/auth/portal-session";
import { ForbiddenError } from "@/lib/auth/permissions";
import { parseComplaintAction } from "@/lib/complaints/rules";
import {
  applyComplaintAction,
  ComplaintActionError,
  fetchComplaintDetail,
  fetchPortalUserNames,
  fetchWorkerNames,
  listComplaintHandlers,
} from "@/lib/data/complaints";
import { hrRouteError, UUID_PATTERN } from "../_route-utils";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

async function loadDetail(id: string) {
  const detail = await fetchComplaintDetail(id);
  if (!detail) throw new ComplaintActionError("NOT_FOUND");
  const { complaint, events } = detail;
  const assignedIds = events.map((e) => e.details?.assigned_to as string | undefined);
  const [names, workers, handlers] = await Promise.all([
    fetchPortalUserNames([
      complaint.received_by,
      complaint.assigned_to,
      ...events.map((e) => e.actor_id),
      ...assignedIds,
    ]),
    complaint.is_anonymous ? Promise.resolve(new Map<string, string>()) : fetchWorkerNames([complaint.worker_id]),
    listComplaintHandlers(),
  ]);
  const { attachment_path, ...rest } = complaint;
  return {
    complaint: {
      ...rest,
      has_attachment: !!attachment_path,
      worker_name: complaint.worker_id ? (workers.get(complaint.worker_id) ?? null) : null,
    },
    events,
    users: Object.fromEntries(names),
    handlers,
  };
}

export async function GET(_request: Request, context: Context) {
  try {
    await requireHrAccess();
    const { id } = await context.params;
    if (!UUID_PATTERN.test(id)) throw new ComplaintActionError("NOT_FOUND");
    return NextResponse.json(await loadDetail(id), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return hrRouteError(error);
  }
}

export async function POST(request: Request, context: Context) {
  try {
    const user = await requireHrAccess();
    try {
      assertSameOrigin(request);
    } catch {
      throw new ForbiddenError("Origin not allowed");
    }
    const { id } = await context.params;
    if (!UUID_PATTERN.test(id)) throw new ComplaintActionError("NOT_FOUND");
    const parsed = parseComplaintAction(await request.json().catch(() => null));
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    await applyComplaintAction(id, user.id, parsed.value);
    return NextResponse.json(await loadDetail(id), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return hrRouteError(error);
  }
}
