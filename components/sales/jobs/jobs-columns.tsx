"use client";

import type { DataColumn } from "@/components/sales/ui/data-table";
import { JobNumber } from "@/components/sales/ui/cells";
import { DueDot } from "@/components/sales/ui/pills";
import { binaStatusLabel, count, dayKey, relative, shortDate, date as fullDate } from "@/lib/sales/format";
import { floorStateLabel } from "@/lib/sales/floor-state";
import { addDays, israelDate } from "@/lib/sales/dates";
import type { JobView } from "@/lib/sales/data/jobs";

/**
 * Jobs table columns (spec §4.9). Start → end: פק״ע · לקוח · תיאור · שלב ברצפה · סטטוס BINA · אספקה · כמות.
 * BINA status collapses below 1280px so the table fits the 1093px floor (sidebar open).
 */

export type JobsDue = "open" | "late" | "today" | "week";

/** Israel day of the job's delivery ("YYYY-MM-DD"), or null. */
export function jobDueDay(job: Pick<JobView, "due_date" | "due_at">): string | null {
  return job.due_date || (job.due_at ? dayKey(job.due_at) || null : null);
}

/** Delivery within the next 7 days, today included (late jobs have their own chip). */
export function isDueThisWeek(job: JobView, today = israelDate()): boolean {
  if (job.due !== "today" && job.due !== "upcoming") return false;
  const day = jobDueDay(job);
  return Boolean(day && day >= today && day <= addDays(today, 6));
}

/** Default order: open jobs first, delivery ascending (late ones come first), undated last. */
export function sortJobs(rows: JobView[]): JobView[] {
  return [...rows].sort((a, b) => {
    const openA = a.is_open === false ? 1 : 0;
    const openB = b.is_open === false ? 1 : 0;
    if (openA !== openB) return openA - openB;
    const dayA = jobDueDay(a);
    const dayB = jobDueDay(b);
    if (dayA !== dayB) {
      if (!dayA) return 1;
      if (!dayB) return -1;
      return dayA < dayB ? -1 : 1;
    }
    return (a.work_order_id ?? 0) - (b.work_order_id ?? 0);
  });
}

export function filterJobsByDue(rows: JobView[], due: JobsDue, today = israelDate()): JobView[] {
  if (due === "late") return rows.filter((job) => job.due === "late");
  if (due === "today") return rows.filter((job) => job.due === "today");
  if (due === "week") return rows.filter((job) => isDueThisWeek(job, today));
  return rows;
}

/** Customer page, jobs section (desktop #jobs, phone seg=jobs). */
export function jobHref(job: Pick<JobView, "customer_code">): string | null {
  if (job.customer_code == null) return null;
  return `/sales/clients/${encodeURIComponent(`bina:${job.customer_code}`)}?seg=jobs#jobs`;
}

export function JobDueCell({ job }: { job: JobView }) {
  const day = jobDueDay(job);
  if (!day) return <span className="text-muted-foreground">—</span>;
  if (job.due === "late") return <DueDot due="late" label={`${shortDate(day)} באיחור`} />;
  if (job.due === "today") return <DueDot due="today" label="היום" />;
  if (job.due === "upcoming") return <span title={fullDate(day)}><DueDot due="upcoming" label={relative(day)} /></span>;
  // Shipped (not open): the date only.
  return <time dateTime={day} title={fullDate(day)} className="text-[13px] tabular-nums text-muted-foreground">{fullDate(day)}</time>;
}

export const jobsColumns: DataColumn<JobView>[] = [
  {
    key: "no",
    header: "פק״ע",
    width: 88,
    cell: (job) => <span className="font-medium"><JobNumber n={job.work_order_id ?? job.bina_id} /></span>,
  },
  {
    key: "customer",
    header: "לקוח",
    width: "22%",
    cell: (job) => <span title={job.customer_name ?? undefined}>{job.customer_name ?? "—"}</span>,
  },
  {
    key: "title",
    header: "תיאור",
    cell: (job) => <span title={job.title ?? undefined}>{job.title ?? "—"}</span>,
  },
  {
    key: "stage",
    header: "שלב ברצפה",
    width: 184,
    cell: (job) => {
      const stage = floorStateLabel(job);
      return <span title={stage} className="text-muted-foreground">{stage}</span>;
    },
  },
  {
    key: "status",
    header: "סטטוס BINA",
    width: 124,
    hideBelow: "xl",
    cell: (job) => binaStatusLabel(job.status_text),
  },
  {
    key: "due",
    header: "אספקה",
    width: 136,
    cell: (job) => <JobDueCell job={job} />,
  },
  {
    key: "qty",
    header: "כמות",
    width: 80,
    align: "end",
    cell: (job) => (job.quantity != null ? count(job.quantity) : "—"),
  },
];
