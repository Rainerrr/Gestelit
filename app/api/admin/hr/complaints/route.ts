import { NextResponse } from "next/server";
import { requireHrAccess } from "@/lib/auth/hr-guard";
import { parseComplaintFilters } from "@/lib/complaints/filters";
import {
  fetchPortalUserNames,
  listComplaintHandlers,
  listComplaints,
} from "@/lib/data/complaints";
import { hrRouteError } from "./_route-utils";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requireHrAccess();
    const filters = parseComplaintFilters(new URL(request.url).searchParams);
    const [complaints, handlers] = await Promise.all([
      listComplaints(filters),
      listComplaintHandlers(),
    ]);
    const names = await fetchPortalUserNames(
      complaints.flatMap((c) => [c.received_by, c.assigned_to]),
    );
    return NextResponse.json(
      {
        complaints: complaints.map(({ attachment_path, ...c }) => ({
          ...c,
          has_attachment: !!attachment_path,
          received_by_name: c.received_by ? (names.get(c.received_by) ?? null) : null,
          assigned_to_name: c.assigned_to ? (names.get(c.assigned_to) ?? null) : null,
        })),
        handlers,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return hrRouteError(error);
  }
}
