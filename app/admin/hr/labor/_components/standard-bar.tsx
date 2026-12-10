import { cn } from "@/lib/utils";

/**
 * Output vs standard (admin spec §5.19, §6.6, G16): a 96×8 bar of "% of standard" with an ink tick at the low-output
 * threshold (80% by default) and a hairline at 100%. Below the threshold the bar is amber, below 5% the units are
 * probably not reported ("בדוק יחידות"). The number next to it carries the meaning; the bar only shows shape.
 */
export function StandardBar({ pct, lowPct, width = 96, className }: { pct: number; lowPct: number; width?: number; className?: string }) {
  const scale = Math.max(125, pct);
  const px = (value: number) => Math.round((Math.max(0, value) / scale) * width);
  const low = pct < lowPct;
  return (
    <span dir="ltr" aria-hidden className={cn("relative inline-block h-2 shrink-0 rounded-[2px] bg-sunken", className)} style={{ width }}>
      <span className={cn("absolute inset-y-0 left-0 rounded-s-[2px]", low ? "bg-due" : "bg-muted-foreground")} style={{ width: px(pct) }} />
      <span className="absolute -inset-y-0.5 w-px bg-foreground" style={{ left: px(lowPct) }} />
      <span className="absolute inset-y-0 w-px bg-rule-strong" style={{ left: px(100) }} />
    </span>
  );
}
