"use client";

import type { ReactNode } from "react";
import { Bar, BarChart, Cell, LabelList, Line, LineChart, ResponsiveContainer, XAxis, YAxis } from "recharts";
import { cn } from "@/lib/utils";
import { int } from "@/lib/format/display";

/**
 * ChartFrame (admin spec §3.6): the one chart wrapper. Only when shape is the answer (a trend of 7–52 points or a
 * short categorical ranking); otherwise use a table with InCellBar.
 * - No gridlines except the baseline; at most 3 y-ticks formatted with display.ts; direct labels, no legend.
 * - Time axes run dir=ltr (left → right). Categorical bars are horizontal, RTL, sorted descending.
 * - One highlighted series (chart-2, purple); the rest chart-1 / chart-5. ≤160px tall.
 * Banned here and everywhere: donut, pie, bar+line combos, single-category 100% charts, #3b82f6.
 */

export type ChartPoint = { key: string; label: string; value: number | null; highlight?: boolean };

export type ChartFrameProps = {
  kind: "column" | "line" | "bar";
  data: ChartPoint[];
  /** Accessible title; also the visible title when `showTitle`. */
  title: string;
  showTitle?: boolean;
  height?: number;
  /** Tick / label formatter (defaults to he-IL integers). */
  format?: (value: number) => string;
  /** A muted footnote under the chart. */
  footnote?: ReactNode;
  className?: string;
};

const SERIES = "hsl(var(--chart-1))";
const QUIET = "hsl(var(--chart-5))";
const HIGHLIGHT = "hsl(var(--chart-2))";
const AXIS = { fontSize: 11, fill: "hsl(var(--muted-foreground))" };

const STEPS = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];

/**
 * Three evenly spaced y-ticks 0 · step · 2×step with a round step that covers the max ("0 · 3 · 6" for a 5-job
 * week, never "0 · 3 · 5"). Integer data (counts) never gets a fractional step.
 */
export function niceTicks(max: number, integers = true): number[] {
  if (!(max > 0)) return [0];
  const half = max / 2;
  const magnitude = 10 ** Math.floor(Math.log10(half));
  for (const factor of STEPS) {
    const step = factor * magnitude;
    if (integers && !Number.isInteger(step)) continue;
    if (step >= half - 1e-9) return [0, step, step * 2];
  }
  return [0, half, max];
}

export function ChartFrame({ kind, data, title, showTitle, height = 160, format = (value) => int(value), footnote, className }: ChartFrameProps) {
  const values = data.map((point) => point.value).filter((value): value is number => typeof value === "number");
  const max = values.length ? Math.max(...values) : 0;
  const ticks = niceTicks(max, values.every((value) => Number.isInteger(value)));
  const domain: [number, number] = [0, ticks[ticks.length - 1] || 1];

  if (kind === "bar") {
    // Categorical ranking: horizontal, sorted descending, labels at the start (RTL), values as direct labels.
    const sorted = [...data].sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
    const rowHeight = 24;
    return (
      <figure className={cn("space-y-1", className)} aria-label={title}>
        {showTitle ? <figcaption className="text-[13px] font-semibold">{title}</figcaption> : null}
        <div style={{ height: Math.min(15, sorted.length) * rowHeight + 8 }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={sorted.slice(0, 15)} layout="vertical" margin={{ top: 4, right: 4, bottom: 4, left: 48 }}>
              <XAxis type="number" hide reversed domain={[0, "dataMax"]} />
              <YAxis type="category" dataKey="label" orientation="right" width={120} tickLine={false} axisLine={false} tick={{ ...AXIS, fill: "hsl(var(--foreground))", fontSize: 12 }} />
              <Bar dataKey="value" barSize={10} radius={2} isAnimationActive={false}>
                {sorted.slice(0, 15).map((point) => <Cell key={point.key} fill={point.highlight ? HIGHLIGHT : SERIES} />)}
                <LabelList dataKey="value" position="left" formatter={(value: unknown) => (typeof value === "number" ? format(value) : "—")} style={{ fontSize: 11, fill: "hsl(var(--foreground))", fontVariantNumeric: "tabular-nums" }} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
        {footnote ? <p className="text-[12px] text-ink-3">{footnote}</p> : null}
      </figure>
    );
  }

  return (
    <figure className={cn("space-y-1", className)} aria-label={title}>
      {showTitle ? <figcaption className="text-[13px] font-semibold">{title}</figcaption> : null}
      {/* Time runs left → right regardless of the page direction. */}
      <div dir="ltr" style={{ height: Math.min(height, 160) }}>
        <ResponsiveContainer width="100%" height="100%">
          {kind === "line" ? (
            <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: "hsl(var(--rule-strong))" }} tick={AXIS} interval="preserveStartEnd" minTickGap={16} />
              <YAxis ticks={ticks} domain={domain} tickFormatter={format} tickLine={false} axisLine={false} tick={AXIS} width={44} />
              <Line dataKey="value" stroke={SERIES} strokeWidth={1.5} dot={false} connectNulls={false} isAnimationActive={false} />
            </LineChart>
          ) : (
            <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: "hsl(var(--rule-strong))" }} tick={AXIS} interval="preserveStartEnd" minTickGap={8} />
              <YAxis ticks={ticks} domain={domain} tickFormatter={format} tickLine={false} axisLine={false} tick={AXIS} width={44} />
              <Bar dataKey="value" radius={[2, 2, 0, 0]} isAnimationActive={false}>
                {data.map((point, index) => <Cell key={point.key} fill={point.highlight ? HIGHLIGHT : index === data.length - 1 ? SERIES : QUIET} />)}
              </Bar>
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>
      {footnote ? <p className="text-[12px] text-ink-3">{footnote}</p> : null}
    </figure>
  );
}
