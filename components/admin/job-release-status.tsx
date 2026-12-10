"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { updateJobAdminApi } from "@/lib/api/admin-management";
import type { JobWithStats } from "@/lib/data/jobs";
import { instantToReleaseDate, isJobScheduled } from "@/lib/data/job-release";

const shortDate = (isoDay: string | null | undefined) => {
  if (!isoDay) return "—";
  const [year, month, day] = isoDay.slice(0, 10).split("-");
  return year && month && day ? `${Number(day)}/${Number(month)}/${year.slice(2)}` : "—";
};

const Dot = ({ tone }: { tone: "neutral" | "amber" }) => (
  <span
    aria-hidden
    className={tone === "amber" ? "h-2 w-2 shrink-0 rounded-full bg-amber-500" : "h-2 w-2 shrink-0 rounded-full bg-slate-400"}
  />
);

/** Small inline markers beside the job number: scheduled release and BINA date change. */
export const JobStatusMarkers = ({ job }: { job: JobWithStats }) => {
  const scheduled = isJobScheduled(job.releaseAt);
  if (!scheduled && !job.binaDateChange) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {scheduled && job.releaseAt && (
        <span className="inline-flex items-center gap-1.5">
          <Dot tone="neutral" />
          מתוזמן ל-{shortDate(instantToReleaseDate(job.releaseAt))}
        </span>
      )}
      {job.binaDateChange && (
        <span className="inline-flex items-center gap-1.5 text-foreground/80">
          <Dot tone="amber" />
          תאריך עודכן ב-BINA
        </span>
      )}
    </span>
  );
};

const errorText = (error: unknown) => {
  const code = error instanceof Error ? error.message : "";
  if (code === "INVALID_RELEASE_DATE") return "התאריך אינו תקין.";
  return "השמירה נכשלה. נסו שוב.";
};

/**
 * Release start date editor and the BINA date-change decision, in the expanded job row.
 * The BINA date is never applied on its own (decision Q3): the admin chooses.
 */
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
    <div className="mb-4 space-y-3 border-b border-border/60 pb-4" onClick={(event) => event.stopPropagation()}>
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label htmlFor={`release-${job.job.id}`} className="text-xs text-muted-foreground">תאריך כניסה לייצור</Label>
          <Input
            id={`release-${job.job.id}`}
            type="date"
            value={releaseDate}
            onChange={(event) => setReleaseDate(event.target.value)}
            className="h-8 w-44 text-sm"
            disabled={saving}
          />
        </div>
        <Button size="sm" variant="outline" className="h-8" onClick={handleSaveRelease} disabled={saving}>שמירת תאריך</Button>
        {scheduled && (
          <Button size="sm" variant="ghost" className="h-8" onClick={handleReleaseNow} disabled={saving}>שחרור עכשיו</Button>
        )}
        <p className="text-xs text-muted-foreground">
          {scheduled
            ? "העובדים יראו את העבודה בתחנות מתחילת היום שנקבע."
            : "העבודה משוחררת: כל התחנות במסלול רואות אותה."}
        </p>
      </div>
      {change && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="inline-flex items-center gap-1.5">
            <Dot tone="amber" />
            BINA הזיז את תאריך האספקה ל-{shortDate(change.binaDueDate)} · בעבודה: {shortDate(change.jobDueDate)}
          </span>
          <Button size="sm" variant="outline" className="h-8" onClick={handleApplyBinaDate} disabled={saving}>עדכון לתאריך BINA</Button>
          <Button size="sm" variant="ghost" className="h-8" onClick={handleKeepJobDate} disabled={saving}>השארת התאריך הנוכחי</Button>
        </div>
      )}
      {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
    </div>
  );
};
