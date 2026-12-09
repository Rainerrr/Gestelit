"use client";

import { cn } from "@/lib/utils";

/**
 * Spark (admin spec §3.3): 64×16 line in chart-5, the last point a 2.5px ink dot. Rendered dir=ltr so time runs
 * left → right. Gaps (null) stay gaps. Pass `max`/`min` to share the y-scale within a column. `title` lists values.
 */
export function Spark({ values, width = 64, height = 16, min, max, title, className, label }: {
  values: Array<number | null | undefined>;
  width?: number;
  height?: number;
  min?: number;
  max?: number;
  title?: string;
  /** Accessible summary ("מגמה: 12 → 18"). */
  label?: string;
  className?: string;
}) {
  const finite = values.filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  if (finite.length === 0) return <span className={cn("inline-block text-ink-3", className)} style={{ width, height }} aria-hidden />;
  const lo = min ?? Math.min(...finite);
  const hi = max ?? Math.max(...finite);
  const span = hi - lo || 1;
  const pad = 2;
  const step = values.length > 1 ? (width - pad * 2) / (values.length - 1) : 0;
  const point = (value: number, index: number) => [pad + index * step, pad + (height - pad * 2) * (1 - (value - lo) / span)] as const;

  // Split into segments at gaps.
  const segments: string[] = [];
  let current: string[] = [];
  values.forEach((value, index) => {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      if (current.length) segments.push(current.join(" "));
      current = [];
      return;
    }
    const [x, y] = point(value, index);
    current.push(`${current.length ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`);
  });
  if (current.length) segments.push(current.join(" "));

  let lastIndex = values.length - 1;
  while (lastIndex >= 0 && (typeof values[lastIndex] !== "number" || !Number.isFinite(values[lastIndex] as number))) lastIndex -= 1;
  const last = lastIndex >= 0 ? point(values[lastIndex] as number, lastIndex) : null;
  const tooltip = title ?? values.map((value) => (typeof value === "number" ? value.toLocaleString("he-IL") : "—")).join(" · ");

  return (
    <svg direction="ltr" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label ?? tooltip} className={cn("inline-block overflow-visible align-middle", className)}>
      <title>{tooltip}</title>
      {segments.map((d, index) => (
        <path key={index} d={d} fill="none" stroke="hsl(var(--chart-5))" strokeWidth={1.25} strokeLinejoin="round" strokeLinecap="round" />
      ))}
      {last ? <circle cx={last[0]} cy={last[1]} r={2.5} fill="hsl(var(--foreground))" /> : null}
    </svg>
  );
}
