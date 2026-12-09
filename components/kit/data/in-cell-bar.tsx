"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * InCellBar (admin spec §3.3): a 4px bar under the number, max 64px, scaled to the column max, chart-5.
 * Toned only past a threshold (`tone`). Use for rankings instead of a chart.
 */
export function InCellBar({ value, max, children, tone, width = 64, className }: {
  value: number | null | undefined;
  /** The column maximum (share the scale within a column). */
  max: number;
  /** The formatted number above the bar. */
  children?: ReactNode;
  tone?: "late" | "due" | null;
  width?: number;
  className?: string;
}) {
  const ratio = typeof value === "number" && Number.isFinite(value) && max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  return (
    <span className={cn("inline-flex flex-col items-end gap-0.5", className)}>
      {children !== undefined ? <span className="num">{children}</span> : null}
      <span aria-hidden className="block h-1 rounded-full bg-transparent" style={{ width }}>
        <span
          className={cn("block h-1 rounded-full", tone === "late" ? "bg-late" : tone === "due" ? "bg-due" : "bg-chart-5")}
          style={{ width: `${Math.round(ratio * width)}px`, marginInlineStart: "auto" }}
        />
      </span>
    </span>
  );
}
