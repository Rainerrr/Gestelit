"use client";

import type { AskInput } from "@/components/ai/assistant-types";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { tokens } from "@/components/kit/tokens";
import type { AiChartArtifact } from "@/lib/ai/charts/types";
import type { AiTableArtifact } from "@/lib/ai/tables/types";
import { BidiText } from "@/components/ai/answer-text";
import { ExportCard } from "@/components/ai/export-card";
import { AiTableArtifactView } from "@/components/ai/table-artifact";
import { SeriesChart } from "@/components/ai/viz/series-chart";
import { BarList } from "@/components/ai/viz/bar-list";
import { DonutChart } from "@/components/ai/viz/donut-chart";
import { KpiRow } from "@/components/ai/viz/kpi-row";
import { PivotTable } from "@/components/ai/viz/pivot-table";

/**
 * A chart in an answer: title, the chart (by type), one muted note, and the Excel card of exactly the data shown.
 * When the chart was drawn from a table of the same answer, "גרף · טבלה" switches to that table (its own card
 * downloads every row), so the answer shows one artifact, not a chart AND a table.
 */

function ChartBody({ chart, onAsk, disabled }: { chart: AiChartArtifact; onAsk?: (input: AskInput) => void; disabled?: boolean }) {
  if (chart.type === "kpi") return <KpiRow chart={chart} />;
  if (chart.type === "pivot") return <PivotTable chart={chart} />;
  if (chart.type === "bar_list") return <BarList chart={chart} onAsk={onAsk} disabled={disabled} />;
  if (chart.type === "donut") return <DonutChart chart={chart} />;
  return <SeriesChart chart={chart} />;
}

export function ChartArtifactView({ chart, table, question, className, onAsk, disabled }: { onAsk?: (input: AskInput) => void; disabled?: boolean; chart: AiChartArtifact; table?: AiTableArtifact | null; question?: string | null; className?: string }) {
  const [view, setView] = useState<"chart" | "table">("chart");
  const showTable = view === "table" && table;
  const headerExport = chart.type === "bar_list" && Boolean(onAsk) && !table;
  return (
    <section dir="rtl" aria-label={chart.title} className={cn("overflow-hidden rounded-2xl border bg-card shadow-sm", className)} data-chart-type={chart.type}>
      <header className="flex items-start gap-2 px-4 pt-4">
        <div className="min-w-0 flex-1">
          <h4 className="text-[15px] font-semibold leading-5"><BidiText text={chart.title} /></h4>
          {chart.type === "bar_list" && chart.xType === "category" && onAsk && !showTable ? <p className="mt-1 text-[13px] text-muted-foreground">בחרו שורה לפירוט</p> : null}
        </div>
        {headerExport ? <ExportCard href={chart.downloadUrl} filename={chart.filename} rows={chart.rows} columns={chart.columns} compact className="press-download press-chart-export" /> : null}
        {table ? (
          <div role="tablist" aria-label="תצוגה" className="flex shrink-0 rounded-md bg-sunken p-0.5 text-[12px]">
            {(["chart", "table"] as const).map((option) => (
              <button
                key={option}
                type="button"
                role="tab"
                aria-selected={view === option}
                onClick={() => setView(option)}
                className={cn("h-6 rounded px-2 transition-colors duration-150", view === option ? "bg-card font-medium text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground", tokens.focusRing)}
              >
                {option === "chart" ? "גרף" : "טבלה"}
              </button>
            ))}
          </div>
        ) : null}
      </header>
      {showTable ? (
        <div className="p-3 pt-2">
          <AiTableArtifactView table={table} question={question} embedded />
        </div>
      ) : (
        <div className="space-y-3 px-4 pb-3 pt-3">
          <div className="animate-in fade-in-0 duration-200 motion-reduce:animate-none">
            <ChartBody chart={chart} onAsk={onAsk} disabled={disabled} />
          </div>
          {chart.note ? <p className="text-[12px] text-muted-foreground"><BidiText text={chart.note} /></p> : null}
          {!headerExport ? <ExportCard href={chart.downloadUrl} filename={chart.filename} rows={chart.rows} columns={chart.columns} compact={chart.type === "bar_list" && Boolean(onAsk)} className={chart.type === "bar_list" && onAsk ? "press-download" : undefined} /> : null}
        </div>
      )}
    </section>
  );
}

/** While a chart or table is being built: the card's shape, quietly shimmering (no layout jump when it lands). */
export function ArtifactSkeleton({ kind }: { kind: "chart" | "table" }) {
  return (
    <div aria-hidden data-artifact-skeleton={kind} className="overflow-hidden rounded-2xl border bg-card shadow-sm p-3 animate-in fade-in-0 duration-200 motion-reduce:animate-none">
      <div className="mb-3 h-3 w-2/5 rounded bg-sunken" />
      {kind === "chart" ? (
        <div className="flex h-28 items-end gap-2" dir="ltr">
          {[40, 62, 48, 80, 66, 90, 72].map((height, index) => (
            <div key={index} className="flex-1 rounded-sm bg-sunken motion-safe:animate-pulse" style={{ height: `${height}%`, animationDelay: `${index * 90}ms` }} />
          ))}
        </div>
      ) : (
        <div className="space-y-2">
          {[0, 1, 2, 3].map((row) => <div key={row} className="h-3 rounded bg-sunken motion-safe:animate-pulse" style={{ animationDelay: `${row * 90}ms` }} />)}
        </div>
      )}
      <div className="mt-3 h-10 rounded-md bg-sunken" />
    </div>
  );
}
