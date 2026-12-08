import { NextResponse } from "next/server";
import { findJobByNumber } from "@/lib/data/jobs";
import { isJobReleased } from "@/lib/data/job-release";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const jobNumber = searchParams.get("jobNumber");

  if (!jobNumber?.trim()) {
    return NextResponse.json(
      { error: "MISSING_JOB_NUMBER", exists: false },
      { status: 400 },
    );
  }

  try {
    const job = await findJobByNumber(jobNumber.trim());
    // A job released with a future date stays hidden from workers until that day.
    if (job && !isJobReleased(job.release_at)) {
      return NextResponse.json({ exists: false, reason: "JOB_NOT_RELEASED" });
    }
    return NextResponse.json({
      exists: Boolean(job),
      job: job ?? undefined,
    });
  } catch (error) {
    console.error("[jobs-validate] unexpected", error);
    return NextResponse.json(
      { error: "UNKNOWN_ERROR", exists: false },
      { status: 500 },
    );
  }
}
