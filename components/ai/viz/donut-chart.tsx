"use client";

import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import type { AiChartArtifact } from "@/lib/ai/charts/types";
import { sliceColor } from "@/components/ai/viz/palette";
import { formatChartValue } from "@/components/ai/viz/format";
import { useReducedMotion } from "@/components/ai/viz/use-reduced-motion";
import * as display from "@/lib/format/display";

/**
 * Parts of ONE whole (the server allows it only for ≤6 non-negative parts of a summable measure). The total sits in
 * the hole; the legend beside it carries value and share, so the slices never need labels.
 */
export function DonutChart({ chart }: { chart: AiChartArtifact }) {
  const reduced = useReducedMotion();
  const currency = chart.series[0]?.currency ?? chart.currency;
  const slices = chart.points.map((point, index) => ({ name: point.x, value: Math.max(0, point.values[0] ?? 0), index }));
  const total = slices.reduce((sum, slice) => sum + slice.value, 0) || 1;
  return (
    <div className="flex flex-wrap items-center gap-4">
      <div className="relative h-36 w-36 shrink-0" role="img" aria-label={`${chart.title}: סה״כ ${formatChartValue(total, chart.unit, currency)}`}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={slices} dataKey="value" nameKey="name" innerRadius="64%" outerRadius="100%" paddingAngle={1} stroke="none" startAngle={90} endAngle={-270} isAnimationActive={!reduced} animationDuration={250}>
              {slices.map((slice) => <Cell key={slice.name} fill={sliceColor(slice.index, slices.length, slice.name === "אחר")} />)}
            </Pie>
            <Tooltip
              content={({ active, payload }) => {
                const entry = active ? payload?.[0] : null;
                if (!entry) return null;
                return (
                  <div dir="rtl" className="rounded-md border bg-popover px-2.5 py-1.5 text-[12px] shadow-float">
                    <p className="font-semibold">{String(entry.name)}</p>
                    <bdi dir="ltr" className="num">{formatChartValue(Number(entry.value), chart.unit, currency)}</bdi>
                  </div>
                );
              }}
            />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-[11px] text-muted-foreground">סה״כ</span>
          <bdi dir="ltr" className="num text-[13px] font-semibold">{formatChartValue(total, chart.unit, currency, { compact: true })}</bdi>
        </div>
      </div>
      <ul className="min-w-0 flex-1 space-y-1 text-[13px]">
        {slices.map((slice) => (
          <li key={slice.name} className="flex items-center gap-2">
            <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: sliceColor(slice.index, slices.length, slice.name === "אחר") }} />
            <span className="min-w-0 flex-1 truncate" title={slice.name}><bdi>{slice.name}</bdi></span>
            <bdi dir="ltr" className="num font-medium">{formatChartValue(slice.value, chart.unit, currency)}</bdi>
            <span className="num w-10 text-end text-muted-foreground">{display.pct((slice.value / total) * 100)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
