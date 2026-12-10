import { NextResponse } from "next/server";
import { isAuthorizedCronRequest } from "@/lib/auth/cron";
import { checkDueJobsAndNotify, cleanupOldNotifications } from "@/lib/data/notifications";
import { checkMaintenanceDueNotifications } from "@/lib/data/maintenance";
import { pruneBinaSyncHistory } from "@/lib/data/bina-sync-history";

export const dynamic = "force-dynamic";

/**
 * Admin notification upkeep, server-side (admin spec R14: no POST on page view). The portal shell used to POST
 * these from every admin page view; it no longer does (NotificationProvider sideEffects={false}), so the Render
 * cron job calls this route instead with Authorization: Bearer $CRON_SECRET. It runs the same three checks, then
 * one piece of database upkeep:
 *  1. cleanup_old_notifications         (was POST /api/admin/notifications/cleanup)
 *  2. check_due_jobs_and_notify         (was POST /api/admin/notifications/check-due-jobs) → job_due_soon
 *  3. check_maintenance_due_and_notify  (was POST /api/admin/maintenance) → station_maintenance_due
 *  4. prune_bina_sync_history           keeps 30 days of BINA sync runs / logs (disk IO, Dec 2026)
 * Each step runs even if an earlier one failed; the response lists every step. The database functions dedupe,
 * so a repeated run creates no duplicate notifications.
 */

type Step = "cleanup" | "dueJobs" | "maintenance" | "syncHistory";

const ADMIN_NOTIFICATION_STEPS: Array<[Step, () => Promise<void>]> = [
  ["cleanup", () => cleanupOldNotifications()],
  ["dueJobs", () => checkDueJobsAndNotify()],
  ["maintenance", () => checkMaintenanceDueNotifications()],
  ["syncHistory", () => pruneBinaSyncHistory()],
];

async function handle(request: Request) {
  if (!isAuthorizedCronRequest(request)) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const steps: Record<Step, "ok" | "failed"> = { cleanup: "failed", dueJobs: "failed", maintenance: "failed", syncHistory: "failed" };
  for (const [name, run] of ADMIN_NOTIFICATION_STEPS) {
    try {
      await run();
      steps[name] = "ok";
    } catch (error) {
      console.error(`[admin-notifications] ${name} failed`, error);
    }
  }
  const ok = Object.values(steps).every((value) => value === "ok");
  console.log("[admin-notifications]", steps);
  return NextResponse.json(ok ? { ok, steps } : { ok, error: "CRON_FAILED", steps }, { status: ok ? 200 : 500 });
}

export const POST = handle;
export const GET = handle;
