"use client";

import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { date, int, time } from "@/lib/format/display";
import { currentStation, daysLate, loadProduction, productionFigures } from "../home/today-data";
import { useSource } from "../home/use-source";

/** Mounted only on demand. A cached floor read is shared with Today, never joined to BINA stage totals. */
export function FloorExceptions({ today, late, summaryCount }: { today:string; late:boolean; summaryCount:number }) {
  const source = useSource(loadProduction, "production", {pollMs: 60_000});
  if (source.forbidden) return <p className="floor-message">אין הרשאה לפירוט העבודות.</p>;
  if (source.error) return <p className="floor-message" role="alert">לא ניתן לעדכן את התור. <button type="button" onClick={source.retry}>ניסיון נוסף</button></p>;
  if (!source.data) return <p className="floor-message" role="status">טוען עבודות מרצפת הייצור…</p>;
  const rows = productionFigures(source.data, today).rows.filter(row => late ? row.overdue : row.dueToday);
  return <div className="floor-exceptions">
    <div className="floor-caption">
      <span>{rows.length ? rows.length > 3 ? <>3 מתוך {int(rows.length)} לפי מועד אספקה</> : "לפי מועד אספקה" : "אין עבודות מתאימות כרגע"}</span>
      <span>{source.refreshing ? "מתעדכן…" : source.data.fetchedAt ? <>רצפת הייצור · <bdi>{time(source.data.fetchedAt)}</bdi></> : null}</span>
    </div>
    {rows.length !== summaryCount && <p role="status">בתור הרצפה נמצאו {int(rows.length)} עבודות. הסיכום עודכן בנפרד.</p>}
    {rows.slice(0,3).map(row => {
      const job = row.job;
      const delay = daysLate(job.due_date, today);
      return <Link key={job.id} href={"/admin/jobs?job=" + encodeURIComponent(job.job_number)}>
        <span>
          <strong><bdi>{job.job_number}</bdi> · <bdi>{job.customer_name || job.description || "ללא שם לקוח"}</bdi></strong>
          <small>{currentStation(row) || (row.needsSetup ? "חסרה הגדרה" : "אין תחנה פעילה")}</small>
        </span>
        <span className="floor-date"><bdi>{date(job.due_date?.slice(0,10) ?? "")}</bdi>
          <small>{late ? delay === 1 ? "יום באיחור" : int(delay) + " ימים באיחור" : "היום"}</small>
        </span>
        <ChevronLeft width={15} aria-hidden />
      </Link>;
    })}
  </div>;
}
