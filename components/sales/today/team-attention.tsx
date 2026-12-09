"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { DueDot } from "@/components/sales/ui/pills";
import { Section } from "@/components/sales/ui/section";
import { EmptyState, InlineError, SkeletonRows } from "@/components/sales/ui/states";
import { TaskRow } from "@/components/sales/ui/task-row";
import { tokens } from "@/components/sales/ui/tokens";
import { cn } from "@/lib/utils";
import type { QuoteView } from "@/lib/sales/data/quotes";
import { activityHref, type LoggerCount } from "./use-today-data";

/**
 * "בצוות: דורש תשומת לב ({n})" (spec §4.3 block 4): the team's stale quotes with the rep's name and the three
 * working quote buttons, then overdue follow-ups grouped by rep: "יוסי לוי · 3 חזרות באיחור [הצג]" → the team
 * activity table with logger + status=follow_up + due=overdue (the same filter the count came from).
 * Progressive disclosure (H6): only the oldest 3 quotes show (each carries 3 buttons, ~150px on phone) before the
 * per-rep lines, which stay visible; "הצג את כל ההצעות ({n})" inserts the rest in place above them.
 */

export const TEAM_QUOTES_VISIBLE = 3;

function OverdueRepRow({ rep }: { rep: LoggerCount }) {
  const href = rep.id ? activityHref({ scope: "team", logger: rep.id, status: "follow_up", due: "overdue" }) : null;
  return (
    <div className="flex min-h-[64px] items-center gap-3 py-2 lg:min-h-11">
      <DueDot due="late" label="" className="shrink-0" />
      <p className="min-w-0 flex-1 truncate text-[15px] lg:text-sm">
        <span className="font-medium">{rep.name}</span>
        <span className="text-muted-foreground"> · {rep.count} חזרות באיחור</span>
      </p>
      {href ? (
        <Button asChild variant="outline" className="h-11 shrink-0 px-4 text-[14px] lg:h-9 lg:text-[13px]">
          <Link href={href} aria-label={`הצג: ${rep.name}, ${rep.count} חזרות באיחור`}>הצג</Link>
        </Button>
      ) : null}
    </div>
  );
}

export function TeamAttention({ quotes, overdue, loading, refreshing, quotesError, overdueError, onRetry }: {
  quotes: QuoteView[];
  overdue: LoggerCount[];
  loading: boolean;
  refreshing: boolean;
  quotesError: boolean;
  overdueError: boolean;
  onRetry: () => void;
}) {
  const total = quotes.length + overdue.reduce((sum, rep) => sum + rep.count, 0);
  const empty = !loading && quotes.length === 0 && overdue.length === 0;
  const failed = quotesError || overdueError;
  const [expanded, setExpanded] = useState(false);
  const shownQuotes = expanded ? quotes : quotes.slice(0, TEAM_QUOTES_VISIBLE);
  const hiddenQuotes = quotes.length - shownQuotes.length;

  const body = () => {
    if (loading) return <div className={tokens.surface}><SkeletonRows count={3} variant="item" /></div>;
    if (empty && !failed) {
      return (
        <div className={tokens.surface}>
          <EmptyState
            text="אין הצעות או חזרות באיחור בצוות"
            action={<Link href="/sales/team" className={cn("inline-flex min-h-11 items-center text-[14px] text-primary hover:underline lg:min-h-9", tokens.focusRing)}>לכל הצוות ←</Link>}
          />
        </div>
      );
    }
    return (
      <>
        {quotes.length || overdue.length ? (
          <ul className={cn(tokens.surface, tokens.rowDivider)}>
            {shownQuotes.map((quote) => (
              <li key={`quote:${quote.id}`} className="px-3">
                <TaskRow kind="quote" item={quote} showRep />
              </li>
            ))}
            {overdue.map((rep) => (
              <li key={`rep:${rep.id ?? rep.name}`} className="px-3">
                <OverdueRepRow rep={rep} />
              </li>
            ))}
          </ul>
        ) : null}
        {hiddenQuotes > 0 ? (
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className={cn("inline-flex min-h-11 items-center text-[14px] text-primary hover:underline lg:min-h-9 lg:text-[13px]", tokens.focusRing)}
          >
            הצג את כל ההצעות ({quotes.length})
          </button>
        ) : null}
        {failed ? <InlineError onRetry={onRetry} /> : null}
      </>
    );
  };

  return (
    <Section title="בצוות: דורש תשומת לב" count={loading ? null : total} refreshing={refreshing}>
      {body()}
    </Section>
  );
}
