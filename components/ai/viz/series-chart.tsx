"use client";

import { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { AiChartArtifact } from "@/lib/ai/charts/types";
import { chartTokens, seriesColor } from "@/components/ai/viz/palette";
import { formatChartValue, shortTimeLabel } from "@/components/ai/viz/format";
import { useReducedMotion } from "@/components/ai/viz/use-reduced-motion";

/**
 * line · area · bar · stacked_bar (admin spec §3.6, adapted for the chat): baseline only, ≤3 y-ticks through
 * display.ts, time runs left → right (dir=ltr), categories rank right → left (RTL). A legend only when there is more
 * than one series, as small direct swatches above the plot. Tooltip in Hebrew with ₪ formatting.
 */

const AXIS = { fontSize: 11, fill: "hsl(var(--muted-foreground))" };
const STEPS = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];

/** 0 · step · 2×step with a round step covering the max (negative values extend below 0). */
export function niceTicks(min: number, max: number, integers: boolean): number[] {
  const top = Math.max(max, 0);
  const bottom = Math.min(min, 0);
  if (!(top > 0) && !(bottom < 0)) return [0, 1];
  const half = Math.max(top, -bottom) / 2;
  const magnitude = 10 ** Math.floor(Math.log10(half));
  let step = half;
  for (const factor of STEPS) {
    const candidate = factor * magnitude;
    if (integers && !Number.isInteger(candidate)) continue;
    if (candidate >= half - 1e-9) {
      step = candidate;
      break;
    }
  }
  return bottom < 0 && top > 0 ? [-step * 2, 0, step * 2] : bottom < 0 ? [-step * 2, -step, 0] : [0, step, step * 2];
}

type Row = { x: string } & Record<string, number | string | null>;

const CURRENCY_CAPTIONS: Record<string, string> = { ILS: "₪ (שקלים)", USD: "$ (דולרים)", EUR: "€ (אירו)", GBP: "£" };
/** null = several currencies (each series names its own). */
const currencyCaption = (currency: string | null | undefined) => (currency === null ? "לפי מטבע" : CURRENCY_CAPTIONS[(currency ?? "ILS").toUpperCase()] ?? currency);

export function SeriesChart({ chart, height = 180 }: { chart: AiChartArtifact; height?: number }) {
  const reduced = useReducedMotion();
  const time = chart.xType === "time";
  const stacked = chart.type === "stacked_bar";
  // Categories read right → left: reverse so the largest sits at the start (right) of an RTL page.
  const points = time ? chart.points : [...chart.points].reverse();
  const data: Row[] = points.map((point) => ({ x: point.x, ...Object.fromEntries(chart.series.map((series, index) => [series.key, point.values[index] ?? null])) }));
  const values = chart.points.flatMap((point) => (stacked ? [point.values.reduce<number>((sum, value) => sum + (value ?? 0), 0)] : point.values)).filter((value): value is number => typeof value === "number");
  const ticks = niceTicks(Math.min(0, ...values), Math.max(0, ...values), chart.unit === "count" && values.every(Number.isInteger));
  const currencyOf = (key: string) => chart.series.find((series) => series.key === key)?.currency ?? chart.currency ?? "ILS";
  // Ticks carry no currency sign (it is in the caption above the plot), so "80 אלף" never wraps on a narrow panel.
  const tick = (value: number) => formatChartValue(value, chart.unit === "money" ? "number" : chart.unit, undefined, { compact: true });
  const unitCaption = chart.unit === "money" ? currencyCaption(chart.series.length > 1 && chart.series.some((series) => series.currency) ? null : chart.series[0]?.currency ?? chart.currency) : chart.unit === "percent" ? "%" : chart.unit === "hours" ? "שעות" : null;
  const animation = { isAnimationActive: !reduced, animationDuration: 250, animationEasing: "ease-out" as const };
  // A custom tick: one line, never wrapped by the axis width.
  const yTick = (props: { x?: number | string; y?: number | string; payload?: { value?: number } }) => (
    <text x={Number(props.x)} y={Number(props.y)} dy={4} textAnchor={time ? "end" : "start"} fontSize={11} fill="hsl(var(--muted-foreground))" style={{ fontVariantNumeric: "tabular-nums" }}>
      {tick(Number(props.payload?.value ?? 0))}
    </text>
  );
  const yAxis = <YAxis ticks={ticks} domain={[ticks[0], ticks[ticks.length - 1]]} tickLine={false} axisLine={false} tick={yTick} width={64} orientation={time ? "left" : "right"} />;
  const xAxis = (
    <XAxis
      dataKey="x"
      tickLine={false}
      axisLine={{ stroke: chartTokens.axis, strokeOpacity: 0.4 }}
      tick={AXIS}
      interval="preserveStartEnd"
      minTickGap={time ? 18 : 6}
      tickFormatter={time ? shortTimeLabel : (label: string) => (label.length > 10 ? `${label.slice(0, 9)}…` : label)}
    />
  );
  const grid = <CartesianGrid vertical={false} horizontalValues={[0]} stroke={chartTokens.grid} />;
  const tooltip = (
    <Tooltip
      cursor={{ fill: "hsl(var(--sunken))", stroke: chartTokens.grid }}
      content={({ active, payload, label }) => {
        if (!active || !payload?.length) return null;
        return (
          <div dir="rtl" className="min-w-36 rounded-md border bg-popover px-2.5 py-1.5 text-[12px] shadow-float">
            <p className="mb-0.5 font-semibold">{String(label ?? "")}</p>
            {payload.map((entry) => {
              const key = String(entry.dataKey);
              const series = chart.series.find((item) => item.key === key);
              return (
                <p key={key} className="flex items-center gap-2">
                  <span aria-hidden className="h-2 w-2 shrink-0 rounded-sm" style={{ background: entry.color }} />
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">{series?.label ?? key}</span>
                  <bdi dir="ltr" className="num font-medium">{formatChartValue(typeof entry.value === "number" ? entry.value : null, chart.unit, currencyOf(key))}</bdi>
                </p>
              );
            })}
          </div>
        );
      }}
    />
  );
  const margin = { top: 8, right: 4, bottom: 0, left: 4 };

  return (
    <div className="space-y-1.5">
      {unitCaption ? <p className="text-[11px] text-muted-foreground">{unitCaption}</p> : null}
      {chart.series.length > 1 ? (
        <ul className="flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-muted-foreground" aria-label="סדרות">
          {chart.series.map((series, index) => (
            <li key={series.key} className="inline-flex items-center gap-1.5">
              <span aria-hidden className="h-2 w-2 rounded-sm" style={{ background: seriesColor(index) }} />
              {series.label}
            </li>
          ))}
        </ul>
      ) : null}
      <div dir={time ? "ltr" : "rtl"} style={{ height }} role="img" aria-label={`${chart.title}: ${chart.points.length} נקודות`}>
        <ResponsiveContainer width="100%" height="100%">
          {chart.type === "line" ? (
            <LineChart data={data} margin={margin}>
              {grid}
              {xAxis}
              {yAxis}
              {tooltip}
              {chart.series.map((series, index) => (
                <Line key={series.key} dataKey={series.key} name={series.label} stroke={seriesColor(index)} strokeWidth={index === 0 ? 2 : 1.5} dot={chart.points.length <= 12 ? { r: 2.5, strokeWidth: 0, fill: seriesColor(index) } : false} activeDot={{ r: 4 }} connectNulls={false} {...animation} />
              ))}
            </LineChart>
          ) : chart.type === "area" ? (
            <AreaChart data={data} margin={margin}>
              {grid}
              {xAxis}
              {yAxis}
              {tooltip}
              {chart.series.map((series, index) => (
                <Area key={series.key} dataKey={series.key} name={series.label} stroke={seriesColor(index)} strokeWidth={1.5} fill={seriesColor(index)} fillOpacity={0.12} connectNulls={false} {...animation} />
              ))}
            </AreaChart>
          ) : (
            <BarChart data={data} margin={margin} barCategoryGap={chart.points.length > 20 ? 2 : "22%"}>
              {grid}
              {xAxis}
              {yAxis}
              {tooltip}
              {chart.series.map((series, index) => (
                <Bar key={series.key} dataKey={series.key} name={series.label} fill={seriesColor(index)} stackId={stacked ? "stack" : undefined} radius={stacked ? 0 : [2, 2, 0, 0]} maxBarSize={36} {...animation} />
              ))}
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>
    </div>
  );
}
