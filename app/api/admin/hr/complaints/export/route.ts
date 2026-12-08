import { NextResponse } from "next/server";
import { requireHrAccess } from "@/lib/auth/hr-guard";
import { parseComplaintFilters } from "@/lib/complaints/filters";
import { buildComplaintsCsv } from "@/lib/complaints/rules";
import {
  fetchComplaintsForExport,
  fetchPortalUserNames,
  fetchWorkerNames,
} from "@/lib/data/complaints";
import { hrRouteError } from "../_route-utils";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    await requireHrAccess();
    const filters = parseComplaintFilters(new URL(request.url).searchParams);
    const { complaints, eventsByComplaint } = await fetchComplaintsForExport(filters);
    const allEvents = [...eventsByComplaint.values()].flat();
    const [users, workers] = await Promise.all([
      fetchPortalUserNames([
        ...complaints.flatMap((c) => [c.received_by, c.assigned_to]),
        ...allEvents.flatMap((e) => [e.actor_id, e.details?.assigned_to as string | undefined]),
      ]),
      fetchWorkerNames(complaints.filter((c) => !c.is_anonymous).map((c) => c.worker_id)),
    ]);
    const csv = buildComplaintsCsv(complaints, eventsByComplaint, {
      user: (id) => (id ? (users.get(id) ?? "משתמש לא ידוע") : ""),
      worker: (id) => (id ? (workers.get(id) ?? "") : ""),
    });
    const date = new Date().toISOString().slice(0, 10);
    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="employee-complaints-${date}.csv"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return hrRouteError(error);
  }
}
