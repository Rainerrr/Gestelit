"use client";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { JobView } from "@/lib/sales/data/jobs";
import { JobRow } from "@/components/sales/ui/job-row";
import { Section } from "@/components/sales/ui/section";
import { EmptyState, Footnote, SkeletonRows } from "@/components/sales/ui/states";
import { tokens } from "@/components/sales/ui/tokens";
import { jobStats } from "./customer-kpis";

/**
 * עבודות פתוחות (spec §4.7, full mode only): the customer's BINA production orders, late first.
 * Empty: "אין עבודות פתוחות." · [הצג גם עבודות שנשלחו]. "כל העבודות ←" opens /sales/jobs filtered to exactly this customer code.
 */

const DUE_ORDER = { late: 0, today: 1, upcoming: 2 } as const;

function sortJobs(rows: JobView[]) {
  return [...rows].sort((a, b) => {
    const open = Number(b.is_open !== false) - Number(a.is_open !== false);
    if (open) return open;
    const due = (a.due ? DUE_ORDER[a.due] : 3) - (b.due ? DUE_ORDER[b.due] : 3);
    if (due) return due;
    return String(a.due_date ?? a.due_at ?? "").localeCompare(String(b.due_date ?? b.due_at ?? ""));
  });
}

export function CustomerJobsSection({ customerCode, hasCode, rows, truncated, loading, refreshing, error, onRetry, showShipped, onShowShipped, variant, className }: {
  /** BINA customer code; the "כל העבודות ←" link filters /sales/jobs by it (not by a name search). */
  customerCode: number | null;
  /** App-created customers without a BINA code have no production orders. */
  hasCode: boolean;
  rows: JobView[] | undefined;
  truncated?: boolean;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  onRetry: () => void;
  showShipped: boolean;
  onShowShipped: (value: boolean) => void;
  /** compact = desktop aside line, item = phone row. */
  variant: "compact" | "item";
  className?: string;
}) {
  const stats = jobStats(rows);
  const shown = sortJobs(showShipped ? rows ?? [] : (rows ?? []).filter((job) => job.is_open !== false));

  let body;
  if (!hasCode) body = <div className={tokens.surface}><EmptyState text="אין עבודות פתוחות." /></div>;
  else if (loading && !rows) body = <div className={tokens.surface}><SkeletonRows count={3} variant="compact" /></div>;
  else if (!shown.length)
    body = (
      <div className={tokens.surface}>
        <EmptyState
          text={showShipped ? "אין עבודות ללקוח הזה." : "אין עבודות פתוחות."}
          action={showShipped ? null : <Button variant="ghost" className="h-11 lg:h-9" onClick={() => onShowShipped(true)}>הצג גם עבודות שנשלחו</Button>}
        />
      </div>
    );
  else
    body = (
      <div className="space-y-2">
        <ul className={cn(tokens.surface, tokens.rowDivider)}>
          {shown.map((job) => (
            <li key={job.bina_id ?? job.work_order_id} className={variant === "item" ? "px-3 py-3" : "px-3"}>
              <JobRow job={job} variant={variant} showCustomer={false} />
            </li>
          ))}
        </ul>
        {!showShipped ? (
          <Button variant="link" className="h-auto min-h-11 p-0 text-[13px] lg:min-h-0" onClick={() => onShowShipped(true)}>הצג גם עבודות שנשלחו</Button>
        ) : null}
        {truncated ? <Footnote>מוצגות 50 העבודות האחרונות.</Footnote> : null}
      </div>
    );

  return (
    <Section
      id="jobs"
      title="עבודות פתוחות"
      count={hasCode && rows ? stats.open : hasCode ? null : 0}
      action={hasCode && customerCode !== null ? { label: "כל העבודות ←", href: `/sales/jobs?customer=${encodeURIComponent(String(customerCode))}` } : undefined}
      refreshing={refreshing}
      error={error}
      onRetry={onRetry}
      className={className}
    >
      {body}
    </Section>
  );
}
