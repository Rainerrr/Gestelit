"use client";

import { LateJobsBlock } from "./late-jobs-block";
import { RecentActivityBlock } from "./recent-activity-block";
import { ReportChips } from "./rep-today";
import { TeamAttention } from "./team-attention";
import { TeamTodayBand } from "./team-today-band";
import { TodoQueue } from "./todo-queue";
import {
  buildQueue,
  loggedWithin30Days,
  loggerCounts,
  staleQuotes,
  useLateJobs,
  useMyFollowUps,
  useMyQuotes,
  useMyRecentActivity,
  useTeamOverdue,
  useTeamQuotes,
  useTeamRecentActivity,
  useTeamToday,
} from "./use-today-data";

/**
 * היום, manager / owner (spec §4.3). Order: "הצוות היום" strip + per-rep one-liner → recent chips (only if the
 * manager logged anything in the last 30 days) → "שלי לטיפול" (one muted line when empty) → "בצוות: דורש תשומת
 * לב" (main) beside late jobs across all customers and the team's recent activity (aside). Never empty for a
 * manager who owns no customers: the team strip always comes first.
 */

export function ManagerToday({ userId, canWrite }: { userId: string | null; canWrite: boolean }) {
  const teamToday = useTeamToday();
  const myRecent = useMyRecentActivity();
  const followUps = useMyFollowUps();
  const myQuotes = useMyQuotes();
  const teamQuotes = useTeamQuotes();
  const teamOverdue = useTeamOverdue();
  const jobs = useLateJobs("all");
  const teamRecent = useTeamRecentActivity();

  const myQueue = buildQueue(followUps.data?.items ?? [], myQuotes.data?.stale ?? []);
  const retryMine = () => {
    followUps.refetch();
    myQuotes.refetch();
  };

  // The manager's own quotes and follow-ups are in "שלי לטיפול"; the team block shows everyone else's.
  const teamStale = staleQuotes(teamQuotes.data?.stale ?? []).filter((quote) => quote.sales_user_id !== userId);
  const overdueByRep = loggerCounts(teamOverdue.data?.summary, userId);
  const retryTeam = () => {
    teamQuotes.refetch();
    teamOverdue.refetch();
  };

  const showChips = canWrite && loggedWithin30Days(myRecent.data?.rows[0]?.at);

  return (
    <>
      <TeamTodayBand
        data={teamToday.data}
        loading={teamToday.loading}
        refreshing={teamToday.refreshing}
        error={Boolean(teamToday.error)}
        onRetry={teamToday.refetch}
      />
      {showChips ? <ReportChips /> : null}

      <div className="space-y-6 min-[1100px]:grid min-[1100px]:grid-cols-12 min-[1100px]:items-start min-[1100px]:gap-6 min-[1100px]:space-y-0">
        <div className="space-y-6 min-[1100px]:col-span-7">
          <TodoQueue
            title="שלי לטיפול"
            variant="manager"
            items={myQueue}
            loading={followUps.loading || myQuotes.loading}
            refreshing={followUps.refreshing || myQuotes.refreshing}
            error={Boolean(followUps.error || myQuotes.error)}
            onRetry={retryMine}
          />
          <TeamAttention
            quotes={teamStale}
            overdue={overdueByRep}
            loading={teamQuotes.loading || teamOverdue.loading}
            refreshing={teamQuotes.refreshing || teamOverdue.refreshing}
            quotesError={Boolean(teamQuotes.error)}
            overdueError={Boolean(teamOverdue.error)}
            onRetry={retryTeam}
          />
        </div>
        <div className="space-y-6 min-[1100px]:col-span-5">
          <LateJobsBlock
            scope="all"
            rows={jobs.rows}
            loading={jobs.loading}
            refreshing={jobs.refreshing}
            error={Boolean(jobs.error)}
            onRetry={jobs.refetch}
          />
          <RecentActivityBlock
            variant="team"
            rows={teamRecent.data?.rows ?? []}
            loading={teamRecent.loading}
            refreshing={teamRecent.refreshing}
            error={Boolean(teamRecent.error)}
            onRetry={teamRecent.refetch}
          />
        </div>
      </div>
    </>
  );
}
