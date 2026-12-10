"use client";

import { cn } from "@/lib/utils";
import type { AiChartArtifact } from "@/lib/ai/charts/types";
import { formatChartValue, formatDelta } from "@/components/ai/viz/format";

/**
 * 1–4 headline figures. The change is computed by the server (never by the model) and reads as a neutral arrow
 * and percentage: whether up is good depends on the measure, so the colour stays quiet.
 */
export function KpiRow({ chart }: { chart: AiChartArtifact }) {
  const kpis = chart.kpis ?? [];
  return (
    <dl className={cn("grid gap-2", kpis.length === 1 ? "grid-cols-1" : kpis.length === 3 ? "grid-cols-3 max-sm:grid-cols-2" : "grid-cols-2")}>
      {kpis.map((kpi, index) => (
        <div key={`${kpi.label}-${index}`} className="min-w-0 rounded-md bg-sunken px-3 py-2.5">
          <dt className="truncate text-[12px] text-muted-foreground" title={kpi.label}>{kpi.label}</dt>
          <dd className="mt-0.5">
            <bdi dir="ltr" className="num block truncate text-[20px] font-semibold leading-7">{formatChartValue(kpi.value, kpi.unit, kpi.currency ?? chart.currency)}</bdi>
            {typeof kpi.deltaPct === "number" ? (
              <span className="mt-0.5 flex flex-wrap items-center gap-x-1 text-[12px] text-muted-foreground">
                <span aria-hidden className={kpi.deltaPct > 0 ? "text-ok" : kpi.deltaPct < 0 ? "text-late" : undefined}>{kpi.deltaPct > 0 ? "▲" : kpi.deltaPct < 0 ? "▼" : "•"}</span>
                <bdi dir="ltr" className="num font-medium text-foreground">{formatDelta(kpi.deltaPct)}</bdi>
                {kpi.compareLabel ? <span>מול {kpi.compareLabel}</span> : null}
                {typeof kpi.compareValue === "number" ? <bdi dir="ltr" className="num">({formatChartValue(kpi.compareValue, kpi.unit, kpi.currency ?? chart.currency)})</bdi> : null}
              </span>
            ) : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}
