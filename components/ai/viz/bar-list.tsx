"use client";

import { useState } from "react";
import { ArrowLeft } from "lucide-react";
import { StageSelector } from "./stage-selector";
import type { AskInput } from "@/components/ai/assistant-types";
import { cn } from "@/lib/utils";
import type { AiChartArtifact } from "@/lib/ai/charts/types";
import { chartTokens } from "@/components/ai/viz/palette";
import { formatChartValue } from "@/components/ai/viz/format";
import { useReducedMotion } from "@/components/ai/viz/use-reduced-motion";

/**
 * A ranked list (top N): label · bar · value, one row each, RTL-native HTML (crisp at any width, readable labels
 * without rotation). The first bar is the highlight; "אחר" is quiet. Bars grow from the start edge.
 */
export function BarList({ chart, onAsk, disabled }: { chart: AiChartArtifact; onAsk?: (input: AskInput) => void; disabled?: boolean }) {
  const [indexSelected, select] = useState(0);
  const pointSelected = chart.points[indexSelected] ?? chart.points[0];
  const interactive = Boolean(onAsk && pointSelected && chart.xType === "category");
  const count = pointSelected?.values[0];
  const showCount = chart.unit === "count" && typeof count === "number" && Number.isInteger(count) && count > 0;
  const orders = /הזמנות/.test(chart.title);
  const caption = !showCount ? "בקשת פירוט בטבלה"
    : count === 1 ? (orders ? "בדיקת הזמנה אחת" : "בדיקת רשומה אחת")
    : "בדיקת " + count.toLocaleString("he-IL") + (orders ? " הזמנות" : " רשומות");
  const stages = interactive && chart.unit === "count" && chart.downloadUrl.startsWith("/api/admin/") &&
    new Set(chart.points.map(point => point.x)).size === chart.points.length &&
    chart.points.every(point => typeof point.values[0] === "number" && Number.isSafeInteger(point.values[0]) && point.values[0] >= 0);
  const reduced = useReducedMotion();
  const values = chart.points.map((point) => point.values[0] ?? 0);
  const max = Math.max(...values.map(Math.abs), 0) || 1;
  const currency = chart.series[0]?.currency ?? chart.currency;
  // This fraction describes only the displayed counts in a stage breakdown.
  // Never infer an order total from an arbitrary grouping or a clipped series.
  const total = stages && orders && chart.xLabel === "שלב" && !chart.note && chart.rows === chart.points.length
    ? values.reduce((sum, value) => sum + value, 0) : 0;
  const share = total > 0 && Number.isSafeInteger(total) && showCount ? Math.round(100 * count / total) : null;
  return (
    <div className={share !== null ? "stage-comparison" : "contents"}>
    {stages ? (
      <StageSelector
        points={chart.points.map(point => ({ label: point.x, count: point.values[0] ?? 0 }))}
        value={pointSelected.x}
        onChange={label => select(chart.points.findIndex(point => point.x === label))}
      />
    ) : <ol className="grid grid-cols-[fit-content(38%)_minmax(0,1fr)_fit-content(36%)] items-center gap-x-3" aria-label={chart.title}>
      {chart.points.map((point, index) => {
        const value = point.values[0];
        const share = Math.abs(value ?? 0) / max;
        const other = point.x === "אחר";
        return (
          <li key={`${point.x}-${index}`} className={cn("relative col-span-full grid grid-cols-subgrid items-center text-sm",interactive ? "min-h-10 px-2" : "min-h-8")}>
            {interactive ? (
              <button type="button" aria-label={`בחירת ${point.x} לפירוט`} aria-pressed={index === indexSelected}
                onClick={() => select(index)}
                className="absolute inset-0 z-10 rounded-lg transition-colors hover:bg-primary/5 focus-visible:outline-primary aria-pressed:bg-primary/10" />
            ) : null}
            <span className={cn("truncate", other && "text-muted-foreground")} title={point.x}><bdi>{point.x}</bdi></span>
            <span className="h-2.5 overflow-hidden rounded-full bg-sunken" aria-hidden>
              <span
                className={cn("block h-full origin-right rounded-full", !reduced && "press-grow")}
                style={{ animationDelay: (index * 35) + "ms", width: `${share ? Math.max(2, share * 100) : 0}%`, background: other ? chartTokens.muted : index === indexSelected ? chartTokens.highlight : "hsl(var(--chart-1))" }}
              />
            </span>
            <bdi dir="ltr" className="num break-words text-right font-semibold">{formatChartValue(value, chart.unit, currency)}</bdi>
          </li>
        );
      })}
    </ol>}
    {share !== null ? (
      <div className="stage-lens">
        <div className="stage-gauge" aria-hidden>
          <svg viewBox="0 0 112 112" fill="none">
            <circle cx="56" cy="56" r="48" stroke="currentColor" opacity=".13" strokeWidth="12" />
            <circle cx="56" cy="56" r="48" stroke="currentColor" strokeWidth="12" pathLength="100"
              strokeDasharray={`${share} 100`} transform="rotate(-90 56 56)" />
          </svg>
          <bdi dir="ltr">{share}%</bdi>
        </div>
        <p aria-live="polite">
          <strong><bdi>{pointSelected.x}</bdi></strong>
          <span><bdi>{count?.toLocaleString("he-IL")}</bdi> מתוך <bdi>{total.toLocaleString("he-IL")}</bdi> בתרשים</span>
        </p>
      </div>
    ) : null}
    {interactive && onAsk && pointSelected ? (
      <button
        type="button" disabled={disabled}
        onClick={() => onAsk({
          label: `פירוט הרשומות · ${pointSelected.x}`,
          prompt: `בהמשך לגרף ״${chart.title}״, הצג בטבלה את הרשומות שמאחורי הקטגוריה ״${pointSelected.x}״ באותו טווח ובאותם סינונים. צרף מזהים ותאריכים אם קיימים. אם הנתונים אינם זמינים, ציין זאת.`,
        })}
        className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary-fill px-3 py-2 text-sm font-medium text-primary-fill-foreground hover:brightness-110 disabled:opacity-50">
        <span key={pointSelected.x} className="min-w-0 break-words"><bdi>{pointSelected.x}</bdi> · {caption}</span>
        <ArrowLeft aria-hidden className="size-5 shrink-0" />
      </button>
    ) : null}
    </div>
  );
}
