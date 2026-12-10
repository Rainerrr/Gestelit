"use client";

import { useId } from "react";
import { cn } from "@/lib/utils";
import { useElementWidth, useEntrance } from "./motion";

/**
 * Sparkline: a trend without axes, as wide as its container. Time runs left → right (dir=ltr, like every time axis
 * in the portal). A 2px line over a 10% wash, the last point a ≥8px dot ringed in the surface colour. Gaps (null)
 * stay gaps. `partialLast` draws the last point hollow: the period is still running ("חודש חלקי").
 * Accessible name: pass `label` (a sentence with the first, last and peak values).
 */
export type SparklineProps = {
  values: Array<number | null | undefined>;
  height?: number;
  /** Accessible summary; the SVG is role="img". */
  label: string;
  /** CSS colour of the line and wash (default: the "this period" purple). */
  color?: string;
  partialLast?: boolean;
  /** Fix the y-scale (e.g. 0) instead of fitting min..max. */
  min?: number;
  className?: string;
};

export function Sparkline({ values, height = 32, label, color = "hsl(var(--chart-current))", partialLast, min, className }: SparklineProps) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const animate = useEntrance();
  const gradientId = useId().replace(/:/g, "");
  const finite = values.filter((value): value is number => typeof value === "number" && Number.isFinite(value));

  const pad = 5;
  const lo = min ?? Math.min(...finite);
  const hi = Math.max(...finite);
  const span = hi - lo || 1;
  const step = values.length > 1 ? (width - pad * 2) / (values.length - 1) : 0;
  const x = (index: number) => pad + index * step;
  const y = (value: number) => pad + (height - pad * 2) * (1 - (value - lo) / span);

  const segments: Array<Array<[number, number]>> = [];
  let current: Array<[number, number]> = [];
  values.forEach((value, index) => {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      if (current.length) segments.push(current);
      current = [];
      return;
    }
    current.push([x(index), y(value)]);
  });
  if (current.length) segments.push(current);

  let lastIndex = values.length - 1;
  while (lastIndex >= 0 && !(typeof values[lastIndex] === "number" && Number.isFinite(values[lastIndex] as number))) lastIndex -= 1;
  const last = lastIndex >= 0 ? ([x(lastIndex), y(values[lastIndex] as number)] as const) : null;

  return (
    <div ref={ref} dir="ltr" className={cn("w-full", className)} style={{ height }}>
      {width > 0 && finite.length > 0 ? (
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} className="block overflow-visible">
          <title>{label}</title>
          <defs>
            <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.14} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          {segments.map((points, index) => {
            const line = points.map(([px, py], i) => `${i ? "L" : "M"}${px.toFixed(1)},${py.toFixed(1)}`).join(" ");
            const area = points.length > 1 ? `${line} L${points[points.length - 1][0].toFixed(1)},${height} L${points[0][0].toFixed(1)},${height} Z` : null;
            return (
              <g key={index}>
                {area ? <path d={area} fill={`url(#${gradientId})`} className={cn(animate && "animate-chart-fade")} /> : null}
                <path
                  d={line}
                  fill="none"
                  stroke={color}
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  pathLength={1}
                  strokeDasharray={animate ? 1 : undefined}
                  className={cn(animate && "animate-chart-draw")}
                />
              </g>
            );
          })}
          {last ? (
            <circle
              cx={last[0]}
              cy={last[1]}
              r={3.5}
              fill={partialLast ? "hsl(var(--card))" : color}
              stroke={partialLast ? color : "hsl(var(--card))"}
              strokeWidth={2}
              className={cn(animate && "animate-chart-fade [animation-delay:600ms]")}
            />
          ) : null}
        </svg>
      ) : null}
    </div>
  );
}
