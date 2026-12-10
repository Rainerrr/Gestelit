import { NextResponse } from "next/server";
import { findJobByNumber } from "@/lib/data/jobs";
import {
  createSession,
  closeActiveSessionsForWorker,
} from "@/lib/data/sessions";
import { isStationOccupied } from "@/lib/data/stations";
import { isJobReleased } from "@/lib/data/job-release";
import {
  requireWorkerOwnership,
  createErrorResponse,
} from "@/lib/auth/permissions";

/**
 * Legacy worker entry: start a session on an existing job by its number.
 *
 * Workers report only on PKAs the production manager released. This route never creates a
 * job: an unknown number is 404, and a job whose release date has not started is 409.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const workerId = body?.workerId as string | undefined;
  const stationId = body?.stationId as string | undefined;
  const jobNumber = body?.jobNumber as string | undefined;
  const instanceId = body?.instanceId as string | undefined;

  if (!workerId || !stationId || !jobNumber?.trim()) {
    return NextResponse.json(
      { error: "MISSING_FIELDS" },
      { status: 400 },
    );
  }

  try {
    // Verify workerId matches authenticated worker
    await requireWorkerOwnership(request, workerId);

    const job = await findJobByNumber(jobNumber);
    if (!job) {
      return NextResponse.json({ error: "JOB_NOT_FOUND" }, { status: 404 });
    }
    if (!isJobReleased(job.release_at)) {
      return NextResponse.json({ error: "JOB_NOT_RELEASED" }, { status: 409 });
    }

    // Check if station is occupied by another worker
    const occupancy = await isStationOccupied(stationId, workerId);
    if (occupancy.occupied) {
      return NextResponse.json(
        {
          error: "STATION_OCCUPIED",
          occupiedBy: occupancy.occupiedBy,
        },
        { status: 409 },
      );
    }

    // Close any existing active sessions for this worker
    // This enforces single-session-per-worker constraint
    await closeActiveSessionsForWorker(workerId);

    const session = await createSession({
      worker_id: workerId,
      station_id: stationId,
      job_id: job.id,
      active_instance_id: instanceId,
    });

    return NextResponse.json({ job, session });
  } catch (error) {
    return createErrorResponse(error, "JOB_SESSION_FAILED");
  }
}
