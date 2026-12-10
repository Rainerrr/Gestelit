"use client";

import Link from "next/link";
import { cn } from "@/lib/utils";
import { binaStatusLabel, count, relative, shortDate } from "@/lib/sales/format";
import { floorStateLabel } from "@/lib/sales/floor-state";
import { classifyDue, type JobView } from "@/lib/sales/data/jobs";
import type { SalesJobRow } from "@/lib/sales/floor-state";
import { JobNumber } from "./cells";
import { DueDot } from "./pills";
import { tokens } from "./tokens";

/**
 * A job (spec §3.3): <bdi> job number, customer link, description, floor stage, BINA status label,
 * DueDot + date, quantity. `table` = one desktop line, `item` = phone row, `compact` = one short line (two lines with
 * description · quantity when the customer is not shown, i.e. the customer page aside).
 * Row-level links lead to the customer's jobs segment (?seg=jobs#jobs).
 */

const customerHref = (job: SalesJobRow) => (job.customer_code != null ? `/sales/clients/${encodeURIComponent(`bina:${job.customer_code}`)}` : null);
/** The customer's jobs segment: where a job row leads (same target as the Jobs table row). */
const customerJobsHref = (job: SalesJobRow) => {
  const href = customerHref(job);
  return href ? `${href}?seg=jobs#jobs` : null;
};

/**
 * The delivery cell, one implementation for the Jobs table, the phone row and the compact row:
 * late "12.12 באיחור" (red dot) · today "היום" (amber) · upcoming "בעוד 2 ימים" (grey dot) · shipped = the date.
 * Never wraps.
 */
export function JobDueText({ job }: { job: JobView | SalesJobRow }) {
  const due = "due" in job ? job.due : classifyDue(job);
  const date = job.due_date ?? job.due_at;
  if (!date) return <span className="whitespace-nowrap text-muted-foreground">—</span>;
  if (due === "late") return <DueDot due="late" label={`${shortDate(date)} באיחור`} className="whitespace-nowrap" />;
  if (due === "today") return <DueDot due="today" label="היום" className="whitespace-nowrap" />;
  if (due === "upcoming") return <span title={shortDate(date)} className="whitespace-nowrap"><DueDot due="upcoming" label={relative(date)} /></span>;
  return <time dateTime={date} className="whitespace-nowrap text-[13px] tabular-nums text-muted-foreground">{shortDate(date)}</time>;
}

const DueText = JobDueText;

/** "description · quantity" (the phone row's third line and the customer aside's second line); null when neither. */
function JobDetails({ job, className }: { job: JobView | SalesJobRow; className?: string }) {
  if (!job.title && job.quantity == null) return null;
  return (
    <p className={cn("truncate text-[13px] text-muted-foreground", className)} title={job.title ?? undefined}>
      {job.title ?? ""}{job.title && job.quantity != null ? " · " : ""}{job.quantity != null ? <span className="tabular-nums">{count(job.quantity)}</span> : null}
    </p>
  );
}

export function JobRow({ job, variant, showCustomer = true, className }: { job: JobView | SalesJobRow; variant: "table" | "item" | "compact"; showCustomer?: boolean; className?: string }) {
  const href = customerHref(job);
  const no = job.work_order_id ?? job.bina_id;
  const customer = showCustomer && job.customer_name ? (
    href ? <Link href={href} className={cn("truncate hover:underline", tokens.focusRing)}>{job.customer_name}</Link> : <span className="truncate">{job.customer_name}</span>
  ) : null;
  const stage = floorStateLabel(job);

  if (variant === "compact") {
    // One line (spec §4.2 phone): "● 12.12 באיחור · פק״ע 91040 · לקוח · שלב". The date never wraps, the customer
    // has priority over the floor stage (which hides on phone), and the whole row opens the customer's jobs.
    const rowHref = customerJobsHref(job);
    if (!showCustomer) {
      // Customer page aside: no customer slot, so the description and quantity (as on the phone row) get a second line.
      return (
        <div className={cn("flex min-h-11 min-w-0 flex-col justify-center py-1.5 text-[14px]", className)}>
          <div className="flex min-w-0 items-center gap-2">
            <span className="shrink-0"><DueText job={job} /></span>
            <span className="shrink-0 whitespace-nowrap text-[13px] text-muted-foreground">פק״ע <JobNumber n={no} /></span>
            {stage ? <span className="min-w-0 truncate text-[13px] text-muted-foreground">{stage}</span> : null}
          </div>
          <JobDetails job={job} />
        </div>
      );
    }
    return (
      <div className={cn("relative flex min-h-11 min-w-0 items-center gap-2 text-[14px]", className)}>
        <span className="shrink-0"><DueText job={job} /></span>
        <span className="shrink-0 whitespace-nowrap text-[13px] text-muted-foreground">פק״ע <JobNumber n={no} /></span>
        {showCustomer && job.customer_name ? (
          rowHref ? (
            <Link href={rowHref} className={cn("min-w-0 truncate font-medium after:absolute after:inset-0 hover:underline", tokens.focusRing)}>{job.customer_name}</Link>
          ) : <span className="min-w-0 truncate font-medium">{job.customer_name}</span>
        ) : null}
        {stage ? <span className="hidden min-w-0 shrink-[100] truncate text-[13px] text-muted-foreground sm:inline">{stage}</span> : null}
      </div>
    );
  }

  if (variant === "item") {
    const jobsHref = customerJobsHref(job);
    const itemCustomer = showCustomer && job.customer_name ? (
      jobsHref ? <Link href={jobsHref} className={cn("truncate hover:underline", tokens.focusRing)}>{job.customer_name}</Link> : <span className="truncate">{job.customer_name}</span>
    ) : null;
    return (
      <div className={cn("min-w-0 space-y-0.5 text-[15px]", className)}>
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="shrink-0 font-medium">פק״ע <JobNumber n={no} /></span>
          {itemCustomer ? <><span aria-hidden className="text-muted-foreground">·</span>{itemCustomer}</> : null}
        </div>
        <div className="flex min-w-0 items-center gap-1.5 text-[13px] text-muted-foreground">
          <span className="truncate">{stage}</span>
          <span aria-hidden>·</span>
          <span className="shrink-0">אספקה</span>
          <DueText job={job} />
        </div>
        <JobDetails job={job} />
      </div>
    );
  }

  return (
    <div className={cn("flex min-h-11 min-w-0 items-center gap-3 text-sm", className)}>
      <span className="w-20 shrink-0 font-medium"><JobNumber n={no} /></span>
      {showCustomer ? <span className="flex w-40 min-w-0 shrink-0">{customer}</span> : null}
      <span className="min-w-0 flex-1 truncate">{job.title ?? "—"}</span>
      <span className="w-40 shrink-0 truncate text-muted-foreground">{stage}</span>
      <span className="w-28 shrink-0 truncate">{binaStatusLabel(job.status_text)}</span>
      <span className="w-28 shrink-0"><DueText job={job} /></span>
      <span className="w-16 shrink-0 text-end tabular-nums">{job.quantity != null ? count(job.quantity) : "—"}</span>
    </div>
  );
}
