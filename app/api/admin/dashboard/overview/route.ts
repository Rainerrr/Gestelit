import { NextResponse } from "next/server";
import {
  requireAdminPassword,
  createErrorResponse,
} from "@/lib/auth/permissions";
import { fetchActiveJobsWithProgress } from "@/lib/data/admin-dashboard";
import { fetchScheduledJobs } from "@/lib/data/job-release";
import { fetchBinaDueDateChanges } from "@/lib/data/bina-date-change";
import { createServiceSupabase } from "@/lib/supabase/client";

export async function GET(request: Request) {
  try {
    await requireAdminPassword(request, { allowQueryPassword: false });
    const [allJobs, scheduled, dateChanges] = await Promise.all([
      fetchActiveJobsWithProgress({ includeWaiting: true }),
      fetchScheduledJobs(createServiceSupabase()),
      fetchBinaDueDateChanges(),
    ]);
    // Scheduled jobs (release date not reached) are listed on their own, not as floor work.
    const scheduledIds = new Set(scheduled.map((job) => job.id));
    const jobs = allJobs.filter((entry) => !scheduledIds.has(entry.job.id));
    return NextResponse.json(
      {
        jobs,
        scheduled,
        binaDateChanges: Array.from(dateChanges.values()),
        fetchedAt: new Date().toISOString(),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return createErrorResponse(error);
  }
}
