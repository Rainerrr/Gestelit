"use client";

import { cn } from "@/lib/utils";

/**
 * RouteTrack (admin spec §3.3): "●●●◐○ כריכה 3/5". One 8×6 segment per station in reading order.
 * done = ink-2 filled · current = purple outline, half filled · pending = outlined rule · malfunction = late.
 * The tooltip lists the stations with their last report. Replaces the progress bars on jobs / overview.
 */
export type RouteStep = {
  name: string;
  state: "done" | "current" | "pending";
  malfunction?: boolean;
  /** "דיווח אחרון 10:42" etc. for the tooltip. */
  lastReport?: string | null;
};

export function RouteTrack({ steps, showLabel = true, className }: { steps: RouteStep[]; showLabel?: boolean; className?: string }) {
  if (!steps.length) return <span className="text-ink-3">—</span>;
  const currentIndex = steps.findIndex((step) => step.state === "current");
  const doneCount = steps.filter((step) => step.state === "done").length;
  const position = currentIndex >= 0 ? currentIndex + 1 : doneCount;
  const current = steps[currentIndex] ?? (doneCount === steps.length ? null : steps[doneCount]);
  const tooltip = steps.map((step, index) => `${index + 1}. ${step.name}${step.malfunction ? " · תקלה" : ""}${step.lastReport ? ` · ${step.lastReport}` : ""}`).join("\n");
  return (
    <span title={tooltip} className={cn("inline-flex min-w-0 items-center gap-2", className)}>
      <span aria-hidden className="inline-flex shrink-0 items-center gap-[3px]">
        {steps.map((step, index) => (
          <span
            key={index}
            className={cn(
              "relative h-1.5 w-2 overflow-hidden rounded-[1px] border",
              step.malfunction
                ? "border-late bg-late"
                : step.state === "done"
                  ? "border-muted-foreground bg-muted-foreground"
                  : step.state === "current"
                    ? "border-primary bg-transparent"
                    : "border-rule-strong bg-transparent",
            )}
          >
            {step.state === "current" && !step.malfunction ? <span className="absolute inset-y-0 start-0 w-1/2 bg-primary" /> : null}
          </span>
        ))}
      </span>
      {showLabel ? (
        <span className="min-w-0 truncate text-[12px] text-muted-foreground">
          {current ? `${current.name} ` : "הושלם "}
          <bdi dir="ltr" className="num">{Math.max(position, doneCount)}/{steps.length}</bdi>
        </span>
      ) : (
        <span className="sr-only">{`${Math.max(position, doneCount)} מתוך ${steps.length}`}</span>
      )}
    </span>
  );
}
