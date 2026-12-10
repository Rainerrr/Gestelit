"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { tokens } from "@/components/kit/tokens";
import { LegendItem } from "./chart-card";
import { useEntrance } from "./motion";

/**
 * BarList: a ranking (or an ordered list, e.g. production stages) as thin horizontal bars in HTML, so Hebrew labels
 * never clip or rotate. Label at the start (right in RTL), the bar grows from the start, the value at the end.
 * One series = one colour (`color`); `segments` split a bar into parts (status: late / due / rest) with a legend.
 * Every row can be a link; hovering a row quiets the others. Bars share one scale (`max`, default the largest).
 */
export type BarSegment = { key: string; value: number; color: string };
export type BarListRow = {
  key: string;
  label: string;
  value: number;
  /** The value as shown ("229,558 ₪"). */
  display: ReactNode;
  /** Muted text after the value ("12%", "3 באיחור"). */
  aside?: ReactNode;
  /** Small line under the label. */
  sub?: ReactNode;
  segments?: BarSegment[];
  href?: string;
  /** Full sentence for the row's accessible name. */
  description?: string;
};

export type BarListProps = {
  rows: BarListRow[];
  ariaLabel: string;
  color?: string;
  max?: number;
  legend?: Array<{ key: string; label: string; color: string }>;
  /** Label column width in px (default 132). */
  labelWidth?: number;
  className?: string;
};

export function BarList({ rows, ariaLabel, color = "hsl(var(--chart-bar))", max, legend, labelWidth = 132, className }: BarListProps) {
  const animate = useEntrance();
  const top = max ?? Math.max(1, ...rows.map((row) => row.value));
  return (
    <div className={cn("min-w-0", className)}>
      {legend?.length ? (
        <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1">
          {legend.map((item) => <LegendItem key={item.key} color={item.color} label={item.label} />)}
        </div>
      ) : null}
      <ul aria-label={ariaLabel} className="group/list space-y-0.5">
        {rows.map((row, index) => {
          const width = Math.max(0, Math.min(100, (row.value / top) * 100));
          const segments = row.segments?.filter((segment) => segment.value > 0) ?? null;
          const bar = (
            <span className="relative block h-2 w-full overflow-hidden rounded-full bg-chart-track" aria-hidden>
              <span
                className={cn("absolute inset-y-0 start-0 flex gap-[2px] rounded-full ltr:origin-left rtl:origin-right", segments?.length && "bg-card", animate && "animate-chart-grow-x")}
                style={{ width: `${width}%`, animationDelay: animate ? `${index * 40}ms` : undefined }}
              >
                {segments && segments.length ? (
                  segments.map((segment, i) => (
                    <span
                      key={segment.key}
                      className={cn("h-full", i === 0 && "rounded-s-full", i === segments.length - 1 && "rounded-e-full")}
                      style={{ flexGrow: segment.value, flexBasis: 0, background: segment.color }}
                    />
                  ))
                ) : (
                  <span className="h-full w-full rounded-full" style={{ background: color }} />
                )}
              </span>
            </span>
          );
          const content = (
            <>
              <span className="min-w-0" style={{ width: labelWidth }}>
                <span className="block truncate text-[13px] leading-5 text-foreground" title={row.label}>{row.label}</span>
                {row.sub ? <span className="block truncate text-[11px] leading-4 text-ink-3">{row.sub}</span> : null}
              </span>
              <span className="min-w-0 flex-1">{bar}</span>
              <span className="flex shrink-0 items-baseline justify-end gap-1.5 text-end" style={{ minWidth: 96 }}>
                <bdi className="num text-[13px] font-medium text-foreground">{row.display}</bdi>
                {row.aside ? <span className="num text-[11px] text-ink-3">{row.aside}</span> : null}
              </span>
            </>
          );
          const rowClass = "flex min-h-9 items-center gap-3 rounded-md px-2 -mx-2 transition-opacity duration-150 group-hover/list:opacity-55 hover:!opacity-100 focus-visible:!opacity-100";
          return (
            <li key={row.key}>
              {row.href ? (
                <Link href={row.href} aria-label={row.description} className={cn(rowClass, "hover:bg-sunken", tokens.focusRing)}>{content}</Link>
              ) : (
                <div className={rowClass} aria-label={row.description}>{content}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
