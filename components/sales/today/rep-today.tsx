"use client";

import { Mic, Plus } from "lucide-react";
import { GlobalSearch } from "@/components/sales/ui/global-search";
import { RecentCustomerChips } from "@/components/sales/ui/recent-customer-chips";
import { tokens } from "@/components/sales/ui/tokens";
import { cn } from "@/lib/utils";
import { useOverlay } from "@/lib/sales/overlay-links";
import type { Hit } from "@/lib/sales/data/search";
import { LateJobsBlock } from "./late-jobs-block";
import { RecentActivityBlock } from "./recent-activity-block";
import { InvoicedQuietRow, QUEUE_ID, RepKpiLine, RepKpiStrip, type RepKpiValues } from "./today-kpis";
import { TodoQueue } from "./todo-queue";
import {
  buildQueue,
  staleQuotes,
  useLateJobs,
  useMonthInvoiced,
  useMyFollowUps,
  useMyQuotes,
  useMyRecentActivity,
  useMyWeekCount,
} from "./use-today-data";

/**
 * היום, rep (spec §4.2). Desktop: chips → to-do KPI strip (no money) → queue (main, start 7/12) + late jobs and
 * recent activity (aside, end 5/12, from 1100px) → quiet "חשבוניות החודש" row. Phone: search hero → chips + voice
 * → queue → late jobs → recent → the KPI line last (the only money on phone).
 */

/**
 * "דווח על:" + voice chip + "לקוח אחר…" (first, so they show on phone without scrolling) + recent customers.
 * One tap to a pre-filled report (spec §5).
 */
export function ReportChips({ className }: { className?: string }) {
  const overlay = useOverlay();
  const handlePick = (hit: Hit) => overlay.open("report", { client: hit.client_ref });
  const handleOther = () => overlay.open("report");
  const handleVoice = () => overlay.open("report", { voice: 1 });
  return (
    <RecentCustomerChips
      label="דווח על:"
      onPick={handlePick}
      className={className}
      leading={(
        <>
          <button type="button" onClick={handleVoice} aria-label="הקלטת דיווח" className={cn(tokens.chip, tokens.chipIdle, tokens.focusRing)}>
            <Mic className="h-4 w-4" aria-hidden />
            קולי
          </button>
          <button type="button" onClick={handleOther} className={cn(tokens.chip, tokens.chipIdle, tokens.focusRing)}>
            <Plus className="h-4 w-4" aria-hidden />
            לקוח אחר…
          </button>
        </>
      )}
    />
  );
}

export function RepToday({ canWrite }: { canWrite: boolean }) {
  const followUps = useMyFollowUps();
  const quotes = useMyQuotes();
  const jobs = useLateJobs("mine");
  const recent = useMyRecentActivity();
  const week = useMyWeekCount();
  const invoiced = useMonthInvoiced();

  const queue = buildQueue(followUps.data?.items ?? [], quotes.data?.stale ?? []);
  const queueLoading = followUps.loading || quotes.loading;
  const retryQueue = () => {
    followUps.refetch();
    quotes.refetch();
  };

  const kpis: RepKpiValues = {
    weekReports: week.data?.total ?? null,
    callbackToday: followUps.data ? followUps.data.counts.overdue + followUps.data.counts.today : null,
    quotesWaiting: quotes.data ? staleQuotes(quotes.data.stale).length : null,
    lateJobs: jobs.data ? jobs.lateCount : null,
    loading: week.loading && followUps.loading && quotes.loading,
  };

  return (
    <>
      <GlobalSearch variant="hero" className="lg:hidden" />
      {canWrite ? <ReportChips /> : null}
      <RepKpiStrip values={kpis} className="max-lg:hidden" />

      <div className="space-y-6 min-[1100px]:grid min-[1100px]:grid-cols-12 min-[1100px]:items-start min-[1100px]:gap-6 min-[1100px]:space-y-0">
        <div className="min-[1100px]:col-span-7">
          <TodoQueue
            id={QUEUE_ID}
            title="לטיפול עכשיו"
            variant="rep"
            items={queue}
            loading={queueLoading}
            refreshing={followUps.refreshing || quotes.refreshing}
            error={Boolean(followUps.error || quotes.error)}
            onRetry={retryQueue}
          />
        </div>
        <div className="space-y-6 min-[1100px]:col-span-5">
          <LateJobsBlock
            scope="mine"
            rows={jobs.rows}
            loading={jobs.loading}
            refreshing={jobs.refreshing}
            error={Boolean(jobs.error)}
            onRetry={jobs.refetch}
          />
          <RecentActivityBlock
            variant="mine"
            rows={recent.data?.rows ?? []}
            loading={recent.loading}
            refreshing={recent.refreshing}
            error={Boolean(recent.error)}
            onRetry={recent.refetch}
          />
        </div>
      </div>

      <InvoicedQuietRow data={invoiced.data} error={Boolean(invoiced.error)} className="max-lg:hidden" />
      <RepKpiLine values={kpis} invoiced={invoiced.error ? undefined : invoiced.data} className="lg:hidden" />
    </>
  );
}
