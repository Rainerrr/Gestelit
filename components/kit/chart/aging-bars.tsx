"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { tokens } from "@/components/kit/tokens";
import { pct } from "@/lib/format/display";
import { useEntrance } from "./motion";

/**
 * AgingBars: ordered buckets (age bands) as columns, each with its amount above and its band and share below.
 * The colour is an ordinal ramp (--chart-age-0 … 4: neutral for "not yet due", then one red hue darker with age;
 * validated for monotone lightness and light-end contrast in both modes). Each column can link to the list of
 * exactly its documents. Order is the bands' order, never sorted by size.
 */
export type AgingBucket = {
  key: string;
  label: string;
  value: number;
  display: ReactNode;
  /** "3 מסמכים" */
  sub?: ReactNode;
  /** CSS colour; default the ramp step by position. */
  color?: string;
  href?: string;
  description?: string;
};

export function AgingBars({ buckets, height = 168, ariaLabel, className }: { buckets: AgingBucket[]; height?: number; ariaLabel: string; className?: string }) {
  const animate = useEntrance();
  const total = buckets.reduce((sum, bucket) => sum + Math.max(0, bucket.value), 0);
  const max = Math.max(1, ...buckets.map((bucket) => bucket.value));
  return (
    <ul aria-label={ariaLabel} className={cn("group/aging grid gap-3", className)} style={{ gridTemplateColumns: `repeat(${buckets.length}, minmax(0, 1fr))` }}>
      {buckets.map((bucket, index) => {
        const share = total > 0 ? (bucket.value / total) * 100 : 0;
        const h = bucket.value > 0 ? Math.max(3, (bucket.value / max) * 100) : 0;
        const content = (
          <>
            <bdi className="num block truncate text-[13px] font-semibold leading-5 text-foreground">{bucket.display}</bdi>
            <span className="relative mt-1.5 flex w-full items-end justify-center" style={{ height }} aria-hidden>
              <span className="absolute inset-x-0 bottom-0 h-px bg-rule-strong" />
              <span
                className={cn("block w-[62%] max-w-14 rounded-t origin-bottom", animate && "animate-chart-grow-y")}
                style={{ height: `${h}%`, background: bucket.color ?? `hsl(var(--chart-age-${Math.min(index, 4)}))`, animationDelay: animate ? `${index * 60}ms` : undefined }}
              />
            </span>
            <span className="mt-2 block text-[12px] leading-4 text-ink-2">{bucket.label}</span>
            <span className="num block text-[11px] leading-4 text-ink-3">{total > 0 ? pct(share) : "—"}{bucket.sub ? <> · {bucket.sub}</> : null}</span>
          </>
        );
        const cell = "flex min-w-0 flex-col items-center rounded-md px-1 pb-1 pt-1 text-center transition-opacity duration-150 group-hover/aging:opacity-55 hover:!opacity-100 focus-visible:!opacity-100";
        return (
          <li key={bucket.key} className="min-w-0">
            {bucket.href ? (
              <Link href={bucket.href} aria-label={bucket.description} className={cn(cell, "hover:bg-sunken", tokens.focusRing)}>{content}</Link>
            ) : (
              <div className={cell} aria-label={bucket.description}>{content}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** A thin (6px) segmented bar of the same buckets, for a KPI tile. */
export function AgingStripMini({ buckets, label }: { buckets: Array<{ key: string; value: number; color?: string }>; label: string }) {
  const animate = useEntrance();
  const parts = buckets.map((bucket, index) => ({ ...bucket, color: bucket.color ?? `hsl(var(--chart-age-${Math.min(index, 4)}))` })).filter((bucket) => bucket.value > 0);
  return (
    <div role="img" aria-label={label} title={label} className={cn("flex h-1.5 w-full gap-[2px] overflow-hidden rounded-full bg-chart-track ltr:origin-left rtl:origin-right", animate && "animate-chart-grow-x")}>
      {parts.map((part, i) => (
        <span key={part.key} className={cn("h-full", i === 0 && "rounded-s-full", i === parts.length - 1 && "rounded-e-full")} style={{ flexGrow: part.value, flexBasis: 0, background: part.color }} />
      ))}
    </div>
  );
}
