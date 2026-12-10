"use client";

import { AppPage } from "@/components/sales/ui/app-page";
import { PageHeader } from "@/components/sales/ui/page-header";
import { InlineError, SkeletonRows } from "@/components/sales/ui/states";
import { tokens } from "@/components/sales/ui/tokens";
import { longDate } from "@/lib/sales/format";
import { useSalesSession } from "@/lib/sales/use-sales-session";
import { ManagerToday } from "./manager-today";
import { RepToday } from "./rep-today";

/**
 * היום (`/sales`, spec §4.2 / §4.3): one page, `isManager` (= sales_team_view) switches the blocks.
 * No filled button in the content (H2): the only filled control is the shell's ⊕. The old hashes
 * (#new-report, #my-reports) are handled once by the shell (§2.3).
 */

const TITLE = "היום";

/** Loading frame in the real layout: header, then skeleton rows where the queue will be. */
export function TodaySkeleton() {
  return (
    <AppPage>
      <div className="space-y-1 max-lg:sr-only">
        <span aria-hidden className="block h-7 w-24 animate-pulse rounded bg-muted" />
        <span aria-hidden className="block h-4 w-48 animate-pulse rounded bg-muted" />
      </div>
      <div className={tokens.surface}><SkeletonRows count={3} variant="item" /></div>
    </AppPage>
  );
}

export function TodayPage() {
  const session = useSalesSession();
  const context = [longDate(new Date()), session.user?.full_name].filter(Boolean).join(" · ");

  if (!session.user) {
    if (session.loading) return <TodaySkeleton />;
    return (
      <AppPage>
        <PageHeader title={TITLE} />
        <InlineError text={session.error?.message ?? "לא הצלחנו לטעון."} onRetry={session.reload} />
      </AppPage>
    );
  }

  return (
    <AppPage>
      <PageHeader title={TITLE} context={context} />
      {session.isManager ? (
        <ManagerToday userId={session.user.id} canWrite={session.canWrite} />
      ) : (
        <RepToday canWrite={session.canWrite} />
      )}
    </AppPage>
  );
}
