"use client";

import { StatusDot } from "@/components/sales/status-dot";
import { dueTone, floorStateLabel, type SalesJobRow } from "@/lib/sales/floor-state";

function formatDate(value: string | null) {
  if (!value) return "לא ידוע";
  return new Intl.DateTimeFormat("he-IL", { dateStyle: "short", timeZone: "Asia/Jerusalem" }).format(new Date(value));
}

function formatQuantity(value: number | null) {
  return value == null ? "—" : Number(value).toLocaleString("he-IL", { maximumFractionDigits: 0 });
}

function DueCell({ job }: { job: SalesJobRow }) {
  const tone = dueTone(job);
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      {tone ? <StatusDot tone={tone} label={tone === "late" ? "באיחור" : "אספקה היום"} /> : null}
      <bdi>{formatDate(job.due_at)}</bdi>
      {tone === "late" ? <span className="text-xs text-muted-foreground">באיחור</span> : tone === "today" ? <span className="text-xs text-muted-foreground">היום</span> : null}
    </span>
  );
}

/** Data grid on desktop, compact rows on phones (no horizontal scroll at 390px). */
export function SalesJobsTable({ rows, showCustomer = false, empty }: { rows: SalesJobRow[]; showCustomer?: boolean; empty: string }) {
  if (rows.length === 0) return <p className="px-1 py-6 text-center text-sm text-muted-foreground">{empty}</p>;
  return (
    <>
      <table className="hidden w-full text-right text-sm md:table">
        <thead>
          <tr className="border-b border-border text-xs text-muted-foreground">
            <th className="px-3 py-2 font-medium">פק״ע</th>
            {showCustomer ? <th className="px-3 py-2 font-medium">לקוח</th> : null}
            <th className="px-3 py-2 font-medium">תיאור</th>
            <th className="px-3 py-2 font-medium">סטטוס BINA</th>
            <th className="px-3 py-2 font-medium">מצב ברצפה</th>
            <th className="px-3 py-2 font-medium">אספקה</th>
            <th className="px-3 py-2 font-medium">כמות</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((job) => (
            <tr key={job.bina_id} className={job.is_open ? "border-b border-border/70 last:border-0" : "border-b border-border/70 text-muted-foreground last:border-0"}>
              <td className="px-3 py-2.5 font-medium"><bdi>{job.work_order_id ?? "—"}</bdi></td>
              {showCustomer ? <td className="px-3 py-2.5">{job.customer_name ?? "—"}</td> : null}
              <td className="max-w-[240px] truncate px-3 py-2.5" title={job.title ?? undefined}>{job.title ?? "—"}</td>
              <td className="px-3 py-2.5 whitespace-nowrap">{job.status_text ?? "לא ידוע"}</td>
              <td className="px-3 py-2.5">{floorStateLabel(job)}</td>
              <td className="px-3 py-2.5"><DueCell job={job} /></td>
              <td className="px-3 py-2.5"><bdi>{formatQuantity(job.quantity)}</bdi></td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="divide-y divide-border md:hidden">
        {rows.map((job) => (
          <li key={job.bina_id} className={job.is_open ? "py-3" : "py-3 text-muted-foreground"}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">
                  <bdi>{job.work_order_id ?? "—"}</bdi>{showCustomer && job.customer_name ? ` · ${job.customer_name}` : ""}
                </p>
                <p className="truncate text-xs text-muted-foreground">{job.title ?? "ללא תיאור"}</p>
              </div>
              <span className="shrink-0 text-xs"><DueCell job={job} /></span>
            </div>
            <p className="mt-1.5 text-sm">{floorStateLabel(job)}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">BINA: {job.status_text ?? "לא ידוע"} · כמות <bdi>{formatQuantity(job.quantity)}</bdi></p>
          </li>
        ))}
      </ul>
    </>
  );
}
