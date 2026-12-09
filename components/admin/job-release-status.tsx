"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { dateKey } from "@/components/ui/hebrew-calendar";
import { StatusMark } from "@/components/kit/data/status-mark";
import { updateJobAdminApi } from "@/lib/api/admin-management";
import type { JobWithStats } from "@/lib/data/jobs";
import { instantToReleaseDate, isJobScheduled } from "@/lib/data/job-release";
import { date } from "@/lib/format/display";

/**
 * Release start and the BINA date-change decision (plan 2.2 / 2.3), in the floor-board job drawer.
 * Exceptions only (R4): a released job shows one muted line, a scheduled one a date, a BINA date change one
 * amber line with its two decisions. The BINA date is never applied on its own (decision Q3): the admin chooses.
 * Dates use the Hebrew DatePicker, never a native date input.
 */

const dayText = (isoDay: string | null | undefined) => (isoDay ? date(isoDay.slice(0, 10)) : "—");

/** Exception marks beside the job number: a scheduled release and a BINA date change. Normal jobs render nothing. */
export const JobStatusMarkers = ({ job }: { job: JobWithStats }) => {
  const scheduled = isJobScheduled(job.releaseAt);
  if (!scheduled && !job.binaDateChange) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
      {scheduled && job.releaseAt ? <StatusMark tone="muted" text={`מתוזמן ל-${dayText(instantToReleaseDate(job.releaseAt))}`} /> : null}
      {job.binaDateChange ? <StatusMark tone="due" text="תאריך עודכן ב-BINA" /> : null}
    </span>
  );
};

const errorText = (error: unknown) => {
  const code = error instanceof Error ? error.message : "";
  if (code === "INVALID_RELEASE_DATE") return "התאריך אינו תקין.";
  return "השמירה נכשלה. נסו שוב.";
};

const toDate = (isoDay: string) => (isoDay ? new Date(`${isoDay}T12:00:00`) : undefined);

export const JobReleaseControls = ({ job, onSaved }: { job: JobWithStats; onSaved?: () => Promise<void> | void }) => {
  const scheduled = isJobScheduled(job.releaseAt);
  const [releaseDate, setReleaseDate] = useState(scheduled && job.releaseAt ? instantToReleaseDate(job.releaseAt) : "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = job.binaDateChange ?? null;

  const save = async (payload: Parameters<typeof updateJobAdminApi>[1]) => {
    setSaving(true);
    setError(null);
    try {
      await updateJobAdminApi(job.job.id, payload);
      await onSaved?.();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveRelease = () => void save({ release_date: releaseDate || null });
  const handleReleaseNow = () => {
    setReleaseDate("");
    void save({ release_date: null });
  };
  const handleApplyBinaDate = () => change && void save({ due_date: change.binaDueDate });
  const handleKeepJobDate = () => change && void save({ bina_due_acknowledged_date: change.binaDueDate });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-48 rounded-md border bg-card">
          <DatePicker
            id={`release-${job.job.id}`}
            label="תאריך כניסה לייצור"
            placeholder="מיד (ללא תאריך)"
            allowPast={false}
            value={toDate(releaseDate)}
            onChange={(value) => setReleaseDate(value ? dateKey(value) : "")}
          />
        </div>
        <Button size="sm" variant="outline" onClick={handleSaveRelease} disabled={saving}>שמירת תאריך</Button>
        {scheduled ? <Button size="sm" variant="ghost" onClick={handleReleaseNow} disabled={saving}>שחרור עכשיו</Button> : null}
      </div>
      <p className="text-[12px] text-muted-foreground">
        {scheduled
          ? "העובדים יראו את העבודה בתחנות מתחילת היום שנקבע."
          : "העבודה משוחררת: כל התחנות במסלול רואות אותה."}
      </p>
      {change ? (
        <div className="space-y-2">
          <StatusMark tone="due" text={`BINA הזיז את מועד האספקה ל-${dayText(change.binaDueDate)} · בעבודה: ${dayText(change.jobDueDate)}`} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={handleApplyBinaDate} disabled={saving}>עדכון לתאריך BINA</Button>
            <Button size="sm" variant="ghost" onClick={handleKeepJobDate} disabled={saving}>השארת התאריך הנוכחי</Button>
          </div>
        </div>
      ) : null}
      {error ? <p className="text-[12px] text-late" role="alert">{error}</p> : null}
    </div>
  );
};
