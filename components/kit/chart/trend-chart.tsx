"use client";

import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { niceTicks } from "@/components/kit/data/chart-frame";
import { DASH, int } from "@/lib/format/display";
import { cn } from "@/lib/utils";
import { LegendItem } from "./chart-card";
import { usePrefersReducedMotion, useEntrance } from "./motion";

/**
 * TrendChart: one measure over time as columns, optionally beside the same points of a comparison series (last
 * year). This period is the house purple, the comparison a quiet grey: emphasis, not a second category. Time runs
 * left → right; the y-scale sits on the right, next to the newest columns (where an RTL reader starts). Three
 * round ticks, hairline grid, a legend for two series, a per-column tooltip with the change. A running period's
 * column is drawn at half strength (`partial`).
 */
export type TrendPoint = {
  key: string;
  /** Axis label ("ינו׳"). */
  label: string;
  /** Tooltip title ("ינואר 2026"). */
  title: string;
  value: number | null;
  compare?: number | null;
  compareTitle?: string;
  partial?: boolean;
};

export type TrendChartProps = {
  data: TrendPoint[];
  seriesLabel: string;
  compareLabel?: string;
  /** Exact value in the tooltip ("229,558 ₪"). */
  format?: (value: number) => string;
  /** Short value on the axis ("500 אלף"). */
  formatAxis?: (value: number) => string;
  height?: number;
  ariaLabel: string;
  className?: string;
};

const CURRENT = "hsl(var(--chart-current))";
const PREVIOUS = "hsl(var(--chart-previous))";
const AXIS = { fontSize: 13, fill: "hsl(var(--ink-2))" };

type TipProps = { active?: boolean; payload?: Array<{ payload: TrendPoint }>; format: (value: number) => string; seriesLabel: string; compareLabel?: string };

function TrendTooltip({ active, payload, format, seriesLabel, compareLabel }: TipProps) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  const change = point.value !== null && point.compare ? ((point.value - point.compare) / point.compare) * 100 : null;
  return (
    <div dir="rtl" className="min-w-[180px] rounded-md border bg-popover px-3 py-2 text-[12px] shadow-float">
      <div className="mb-1 font-semibold text-foreground">{point.title}{point.partial ? <span className="font-normal text-ink-3"> · חלקי</span> : null}</div>
      <div className="flex items-center justify-between gap-4">
        <LegendItem color={CURRENT} label={seriesLabel} />
        <bdi className="num font-medium text-foreground">{point.value === null ? DASH : format(point.value)}</bdi>
      </div>
      {compareLabel ? (
        <div className="mt-0.5 flex items-center justify-between gap-4">
          <LegendItem color={PREVIOUS} label={point.compareTitle ?? compareLabel} />
          <bdi className="num text-ink-2">{point.compare === null || point.compare === undefined ? DASH : format(point.compare)}</bdi>
        </div>
      ) : null}
      {change !== null ? (
        <div className={cn("num mt-1 border-t pt-1 text-ink-2")}>{`${change >= 0 ? "▲" : "▼"} ${Math.abs(change).toFixed(Math.abs(change) < 10 ? 1 : 0)}% מול ${compareLabel ?? ""}`}</div>
      ) : null}
    </div>
  );
}

export function TrendChart({ data, seriesLabel, compareLabel, format = (v) => int(v), formatAxis = (v) => int(v), height = 220, ariaLabel, className }: TrendChartProps) {
  const animate = useEntrance();
  const reduced = usePrefersReducedMotion();
  const hasCompare = Boolean(compareLabel) && data.some((point) => typeof point.compare === "number");
  const values = data.flatMap((point) => [point.value, hasCompare ? point.compare : null]).filter((value): value is number => typeof value === "number");
  const ticks = niceTicks(values.length ? Math.max(...values) : 0, false);
  const domain: [number, number] = [0, ticks[ticks.length - 1] || 1];

  return (
    <figure className={cn("min-w-0", className)}>
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1" aria-hidden={!hasCompare}>
        <LegendItem color={CURRENT} label={seriesLabel} />
        {hasCompare ? <LegendItem color={PREVIOUS} label={compareLabel} /> : null}
        {data.some((point) => point.partial) ? <LegendItem color={CURRENT} hollow label="חודש חלקי" /> : null}
      </div>
      <div dir="ltr" role="img" aria-label={ariaLabel} style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 4, right: 0, bottom: 0, left: 0 }} barGap={2} barCategoryGap="22%">
            <CartesianGrid vertical={false} stroke="hsl(var(--chart-grid))" strokeWidth={1} />
            <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: "hsl(var(--rule-strong))" }} tick={AXIS} interval={0} minTickGap={0} height={22} />
            <YAxis
              orientation="right"
              ticks={ticks}
              domain={domain}
              tickLine={false}
              axisLine={false}
              width={64}
              // One unwrapped line per tick ("600 אלף"); Recharts' own tick wraps at spaces.
              tick={({ x, y, payload }: { x: number; y: number; payload: { value: number } }) => (
                <text x={x + 50} y={y} dy={4} textAnchor="start" fontSize={AXIS.fontSize} fill={AXIS.fill} direction="rtl" unicodeBidi="isolate">
                  {formatAxis(payload.value)}
                </text>
              )}
            />
            <Tooltip
              cursor={{ fill: "hsl(var(--sunken))" }}
              isAnimationActive={false}
              content={<TrendTooltip format={format} seriesLabel={seriesLabel} compareLabel={compareLabel} />}
            />
            {hasCompare ? (
              <Bar dataKey="compare" name={compareLabel} fill={PREVIOUS} radius={[3, 3, 0, 0]} maxBarSize={14} isAnimationActive={animate && !reduced} animationDuration={700} animationEasing="ease-out" />
            ) : null}
            <Bar dataKey="value" name={seriesLabel} fill={CURRENT} radius={[3, 3, 0, 0]} maxBarSize={14} isAnimationActive={animate && !reduced} animationDuration={800} animationEasing="ease-out">
              {data.map((point) => (
                <Cell key={point.key} fill={CURRENT} fillOpacity={point.partial ? 0.38 : 1} stroke={point.partial ? CURRENT : undefined} strokeWidth={point.partial ? 1 : 0} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}
