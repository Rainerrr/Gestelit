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
 * DueDot + date, quantity. `table` = one desktop line, `item` = phone row, `compact` = one short line.
 */

const customerHref = (job: SalesJobRow) => (job.customer_code != null ? `/sales/clients/${encodeURIComponent(`bina:${job.customer_code}`)}` : null);

function DueText({ job }: { job: JobView | SalesJobRow }) {
  const due = "due" in job ? job.due : classifyDue(job);
  const date = job.due_date ?? job.due_at;
  if (!date) return <span className="text-muted-foreground">—</span>;
  if (due === "late") return <DueDot due="late" label={`${shortDate(date)} באיחור`} />;
  if (due === "today") return <DueDot due="today" label="היום" />;
  return <span title={shortDate(date)} className="text-[13px] tabular-nums">{relative(date)}</span>;
}

export function JobRow({ job, variant, showCustomer = true, className }: { job: JobView | SalesJobRow; variant: "table" | "item" | "compact"; showCustomer?: boolean; className?: string }) {
  const href = customerHref(job);
  const no = job.work_order_id ?? job.bina_id;
  const customer = showCustomer && job.customer_name ? (
    href ? <Link href={href} className={cn("truncate hover:underline", tokens.focusRing)}>{job.customer_name}</Link> : <span className="truncate">{job.customer_name}</span>
  ) : null;
  const stage = floorStateLabel(job);

  if (variant === "compact") {
    return (
      <div className={cn("flex min-h-10 min-w-0 items-center gap-2 text-[14px]", className)}>
        <DueText job={job} />
        <span aria-hidden className="text-muted-foreground">·</span>
        <span className="truncate text-muted-foreground">{stage}</span>
        {customer ? <><span aria-hidden className="text-muted-foreground">·</span>{customer}</> : null}
        <span className="ms-auto shrink-0 text-[13px] text-muted-foreground"><JobNumber n={no} /></span>
      </div>
    );
  }

  if (variant === "item") {
    return (
      <div className={cn("min-w-0 space-y-0.5 text-[15px]", className)}>
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="shrink-0 font-medium">פק״ע <JobNumber n={no} /></span>
          {customer ? <><span aria-hidden className="text-muted-foreground">·</span>{customer}</> : null}
        </div>
        <div className="flex min-w-0 items-center gap-1.5 text-[13px] text-muted-foreground">
          <span className="truncate">{stage}</span>
          <span aria-hidden>·</span>
          <span className="shrink-0">אספקה</span>
          <DueText job={job} />
        </div>
        {job.title || job.quantity != null ? (
          <p className="truncate text-[13px] text-muted-foreground">
            {job.title ?? ""}{job.title && job.quantity != null ? " · " : ""}{job.quantity != null ? count(job.quantity) : ""}
          </p>
        ) : null}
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
