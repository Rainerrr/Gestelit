"use client";

import { Section } from "@/components/sales/ui/section";
import { SkeletonRows } from "@/components/sales/ui/states";
import { JobRow } from "@/components/sales/ui/job-row";
import { tokens } from "@/components/sales/ui/tokens";
import { cn } from "@/lib/utils";
import type { JobView } from "@/lib/sales/data/jobs";

/**
 * "עבודות באיחור או להיום" (spec §4.2 RP4, §4.3): the top 3 open jobs that are late or due today, with red/amber
 * dots + text and <bdi> job numbers. Hidden entirely when there are none. Reps: own customers; managers: all.
 */

const TOP = 3;

export function LateJobsBlock({ rows, loading, refreshing, error, onRetry, scope }: {
  rows: JobView[];
  loading: boolean;
  refreshing: boolean;
  error: boolean;
  onRetry: () => void;
  scope: "mine" | "all";
}) {
  if (!loading && !error && rows.length === 0) return null;
  const href = scope === "all" ? "/sales/jobs?due=late&scope=all" : "/sales/jobs?due=late";
  return (
    <Section
      title="עבודות באיחור או להיום"
      count={loading ? null : rows.length}
      action={{ label: "הכל ←", href }}
      refreshing={refreshing}
      error={error && !rows.length ? "לא הצלחנו לטעון." : null}
      onRetry={onRetry}
    >
      {loading ? (
        <div className={tokens.surface}><SkeletonRows count={2} variant="compact" /></div>
      ) : (
        <ul className={cn(tokens.surface, tokens.rowDivider)}>
          {rows.slice(0, TOP).map((job) => (
            <li key={job.bina_id} className="px-3 py-1">
              <JobRow job={job} variant="compact" />
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
