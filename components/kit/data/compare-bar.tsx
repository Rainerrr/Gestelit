"use client";

import { cn } from "@/lib/utils";
import { int } from "@/lib/format/display";

/**
 * CompareBar (admin spec §3.3): a 120×8 bullet. Actual in ink-2, the target as an ink tick, scrap as a red segment
 * appended. The label is the legend: "120 תקינות · 6 פסולות / 250". Per job, never a mixed-unit sum.
 */
export function CompareBar({ actual, target, scrap = 0, width = 120, showLabel = true, labels, className }: {
  actual: number;
  target: number | null | undefined;
  scrap?: number;
  width?: number;
  showLabel?: boolean;
  labels?: { actual?: string; scrap?: string };
  className?: string;
}) {
  const scale = Math.max(target ?? 0, actual + scrap, 1);
  const px = (value: number) => Math.max(0, Math.round((value / scale) * width));
  const legend = `${int(actual)} ${labels?.actual ?? "תקינות"}${scrap ? ` · ${int(scrap)} ${labels?.scrap ?? "פסולות"}` : ""}${target ? ` / ${int(target)}` : ""}`;
  return (
    <span className={cn("inline-flex items-center gap-2", className)} title={legend}>
      <span dir="ltr" aria-hidden className="relative inline-block h-2 shrink-0 rounded-[2px] bg-sunken" style={{ width }}>
        <span className="absolute inset-y-0 left-0 rounded-s-[2px] bg-muted-foreground" style={{ width: px(actual) }} />
        {scrap ? <span className="absolute inset-y-0 bg-late" style={{ left: px(actual), width: Math.max(1, px(scrap)) }} /> : null}
        {target ? <span className="absolute -inset-y-0.5 w-px bg-foreground" style={{ left: Math.min(width - 1, px(target)) }} /> : null}
      </span>
      {showLabel ? <span className="num whitespace-nowrap text-[12px] text-muted-foreground">{legend}</span> : <span className="sr-only">{legend}</span>}
    </span>
  );
}
