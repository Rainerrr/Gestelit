"use client";

import Link from "next/link";
import { Section, type SectionAction } from "@/components/sales/ui/section";
import { SkeletonRows } from "@/components/sales/ui/states";
import { JobRow } from "@/components/sales/ui/job-row";
import { tokens } from "@/components/sales/ui/tokens";
import { cn } from "@/lib/utils";
import type { JobView } from "@/lib/sales/data/jobs";

/**
 * "עבודות באיחור או להיום" (spec §4.2 RP4, §4.3): the top 3 open jobs that are late or due today, with red/amber
 * dots + text and <bdi> job numbers. Hidden entirely when there are none. Reps: own customers; managers: all.
 *
 * Every number links to a jobs view showing that same number: with one kind only, "הכל ←" opens that kind
 * (due=late per spec, or due=today). With both, the header link is replaced by "{n} באיחור ←" · "{n} להיום ←"
 * under the rows, because the jobs page has no late+today filter.
 */

const TOP = 3;

export function jobsDueHref(due: "late" | "today", scope: "mine" | "all") {
  return scope === "all" ? `/sales/jobs?due=${due}&scope=all` : `/sales/jobs?due=${due}`;
}

const footerLink = cn("inline-flex min-h-11 items-center text-[13px] text-primary hover:underline lg:min-h-9", tokens.focusRing);

export function LateJobsBlock({ rows, loading, refreshing, error, onRetry, scope }: {
  rows: JobView[];
  loading: boolean;
  refreshing: boolean;
  error: boolean;
  onRetry: () => void;
  scope: "mine" | "all";
}) {
  if (!loading && !error && rows.length === 0) return null;
  const late = rows.filter((job) => job.due === "late").length;
  const today = rows.length - late;
  const both = late > 0 && today > 0;
  const action: SectionAction | undefined = !rows.length || both ? undefined : { label: "הכל ←", href: jobsDueHref(late ? "late" : "today", scope) };
  return (
    <Section
      title="עבודות באיחור או להיום"
      count={loading ? null : rows.length}
      action={action}
      refreshing={refreshing}
      error={error && !rows.length ? "לא הצלחנו לטעון." : null}
      onRetry={onRetry}
    >
      {loading ? (
        <div className={tokens.surface}><SkeletonRows count={2} variant="compact" /></div>
      ) : (
        <>
          <ul className={cn(tokens.surface, tokens.rowDivider)}>
            {rows.slice(0, TOP).map((job) => (
              <li key={job.bina_id} className="px-3 py-1">
                <JobRow job={job} variant="compact" />
              </li>
            ))}
          </ul>
          {both ? (
            <p className="flex flex-wrap items-center gap-x-2 text-[13px] text-muted-foreground">
              <Link href={jobsDueHref("late", scope)} className={footerLink}>{late} באיחור ←</Link>
              <span aria-hidden>·</span>
              <Link href={jobsDueHref("today", scope)} className={footerLink}>{today} להיום ←</Link>
            </p>
          ) : null}
        </>
      )}
    </Section>
  );
}
