"use client";

import { cn } from "@/lib/utils";
import type { AiChartArtifact } from "@/lib/ai/charts/types";
import { chartTokens } from "@/components/ai/viz/palette";
import { formatChartValue } from "@/components/ai/viz/format";

/**
 * A cross-tab (rows × columns) with heat shading: the larger the cell, the stronger the brand tint, so the eye finds
 * the hot spots before reading numbers. Row and column totals when the values add up. Scrolls sideways inside its
 * own frame on narrow panels; the first column stays put.
 */
export function PivotTable({ chart }: { chart: AiChartArtifact }) {
  const pivot = chart.pivot;
  if (!pivot) return null;
  const values = pivot.cells.flat().filter((value): value is number => typeof value === "number");
  const max = Math.max(...values.map(Math.abs), 0) || 1;
  const additive = chart.unit !== "percent";
  const rowTotal = (row: number) => pivot.cells[row]?.reduce<number>((sum, value) => sum + (value ?? 0), 0) ?? 0;
  const colTotal = (col: number) => pivot.cells.reduce<number>((sum, row) => sum + (row[col] ?? 0), 0);
  const fmt = (value: number | null | undefined) => formatChartValue(value, chart.unit, chart.currency, { compact: true });
  return (
    <div className="overflow-x-auto overscroll-x-contain rounded-md border" tabIndex={0} role="region" aria-label={chart.title}>
      <table className="w-full min-w-max border-collapse text-[12px]">
        <thead className="bg-sunken">
          <tr>
            <th scope="col" className="sticky start-0 bg-sunken px-2 py-1.5 text-start font-semibold text-muted-foreground">{pivot.rowLabel}</th>
            {pivot.cols.map((col) => <th key={col} scope="col" className="px-2 py-1.5 text-end font-semibold text-muted-foreground">{col}</th>)}
            {additive ? <th scope="col" className="px-2 py-1.5 text-end font-semibold">סה״כ</th> : null}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {pivot.rows.map((row, r) => (
            <tr key={row}>
              <th scope="row" className="sticky start-0 max-w-[10rem] truncate bg-card px-2 py-1.5 text-start font-normal" title={row}><bdi>{row}</bdi></th>
              {pivot.cols.map((col, c) => {
                const value = pivot.cells[r]?.[c] ?? null;
                return (
                  <td key={col} className={cn("num px-2 py-1.5 text-end", value === null && "text-ink-3")} style={value === null ? undefined : { background: chartTokens.heat(Math.abs(value) / max) }}>
                    <bdi dir="ltr">{fmt(value)}</bdi>
                  </td>
                );
              })}
              {additive ? <td className="num px-2 py-1.5 text-end font-semibold"><bdi dir="ltr">{fmt(rowTotal(r))}</bdi></td> : null}
            </tr>
          ))}
        </tbody>
        {additive ? (
          <tfoot className="rule-double bg-sunken font-semibold">
            <tr>
              <th scope="row" className="sticky start-0 bg-sunken px-2 py-1.5 text-start">סה״כ</th>
              {pivot.cols.map((col, c) => <td key={col} className="num px-2 py-1.5 text-end"><bdi dir="ltr">{fmt(colTotal(c))}</bdi></td>)}
              <td className="num px-2 py-1.5 text-end"><bdi dir="ltr">{fmt(pivot.cells.reduce((sum, _row, r) => sum + rowTotal(r), 0))}</bdi></td>
            </tr>
          </tfoot>
        ) : null}
      </table>
    </div>
  );
}
