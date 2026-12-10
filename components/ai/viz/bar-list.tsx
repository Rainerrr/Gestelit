"use client";

import { cn } from "@/lib/utils";
import type { AiChartArtifact } from "@/lib/ai/charts/types";
import { chartTokens } from "@/components/ai/viz/palette";
import { formatChartValue } from "@/components/ai/viz/format";
import { useReducedMotion } from "@/components/ai/viz/use-reduced-motion";

/**
 * A ranked list (top N): label · bar · value, one row each, RTL-native HTML (crisp at any width, readable labels
 * without rotation). The first bar is the highlight; "אחר" is quiet. Bars grow from the start edge.
 */
export function BarList({ chart }: { chart: AiChartArtifact }) {
  const reduced = useReducedMotion();
  const values = chart.points.map((point) => point.values[0] ?? 0);
  const max = Math.max(...values.map(Math.abs), 0) || 1;
  const currency = chart.series[0]?.currency ?? chart.currency;
  return (
    <ol className="space-y-1.5" aria-label={chart.title}>
      {chart.points.map((point, index) => {
        const value = point.values[0];
        const share = Math.abs(value ?? 0) / max;
        const other = point.x === "אחר";
        return (
          <li key={`${point.x}-${index}`} className="grid grid-cols-[minmax(0,9.5rem)_minmax(0,1fr)_auto] items-center gap-2 text-[13px]">
            <span className={cn("truncate", other && "text-muted-foreground")} title={point.x}><bdi>{point.x}</bdi></span>
            <span className="h-2.5 overflow-hidden rounded-sm bg-sunken" aria-hidden>
              <span
                className={cn("block h-full origin-right rounded-sm", !reduced && "animate-in fade-in-0 duration-300")}
                style={{ width: `${Math.max(2, share * 100)}%`, background: other ? chartTokens.muted : index === 0 ? chartTokens.highlight : "hsl(var(--chart-1))" }}
              />
            </span>
            <bdi dir="ltr" className="num min-w-[4.5rem] text-end font-medium">{formatChartValue(value, chart.unit, currency)}</bdi>
          </li>
        );
      })}
    </ol>
  );
}
