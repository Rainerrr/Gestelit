"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { cn } from "@/lib/utils";
import { tokens } from "@/components/kit/tokens";
import { DASH, int, pct } from "@/lib/format/display";
import { useCountUp } from "./motion";

/**
 * KpiTile: one headline number of a dashboard band. The number dominates (28px, counts up once), the label and the
 * comparison recede (13 / 12px ink). Optional `visual` under it (a Sparkline or a thin segmented bar). The whole
 * tile is one link to the list or page behind the number (`href`); it lifts its border on hover/focus.
 *
 * Delta: "▲ 12% מול 1.11–10.11". Green/red only when `good` says which direction is good; grey otherwise, and grey
 * for a change under 1%. No base (previous = 0) → the absolute change, never "▲ ∞%".
 */
export type KpiDelta = {
  current: number;
  previous: number;
  /** Which direction is good: colours the arrow. Omit for a neutral measure (purchasing spend). */
  good?: "up" | "down";
  /** "מול 1.11–10.11" */
  compare: string;
  /** Formats the absolute change when there is no base. */
  formatAbs?: (value: number) => string;
};

export type KpiTileProps = {
  label: string;
  value: number | null;
  /** Number → text for the big figure (default he-IL integer). */
  format?: (value: number) => string;
  /** A small unit after the number ("₪"). */
  unit?: string;
  delta?: KpiDelta | null;
  /** A muted line instead of / after the delta ("6 לקוחות באיחור"). */
  note?: ReactNode;
  visual?: ReactNode;
  href?: string;
  /** Full sentence for screen readers and the hover title. */
  description?: string;
  loading?: boolean;
  /** The source failed: "—" and the reason in the title. */
  unavailable?: string | null;
  className?: string;
};

export function deltaParts(delta: KpiDelta) {
  const diff = delta.current - delta.previous;
  const change = delta.previous > 0 ? (diff / delta.previous) * 100 : null;
  const direction: "up" | "down" | "flat" = diff === 0 || (change !== null && Math.abs(change) < 1) ? "flat" : diff > 0 ? "up" : "down";
  const arrow = direction === "up" ? "▲" : direction === "down" ? "▼" : "";
  const body = change !== null ? pct(Math.abs(change)) : (delta.formatAbs ?? int)(Math.abs(diff));
  const tone = !delta.good || direction === "flat" ? "neutral" : direction === delta.good ? "ok" : "late";
  return { text: direction === "flat" ? "ללא שינוי" : `${arrow} ${body}`.trim(), tone, direction, change } as const;
}

const TONE = { ok: "text-ok", late: "text-late", neutral: "text-ink-2" } as const;

export function KpiTile({ label, value, format = (n) => int(n), unit, delta, note, visual, href, description, loading, unavailable, className }: KpiTileProps) {
  const shown = useCountUp(loading || unavailable ? null : value);
  const text = shown === null ? DASH : format(shown);
  const finalText = value === null || unavailable ? DASH : format(value);
  const long = finalText.length > 9;
  const d = delta && !loading && !unavailable ? deltaParts(delta) : null;
  const aria = description ?? `${label}: ${finalText}${unit ? ` ${unit}` : ""}${d ? `, ${d.text} ${delta?.compare ?? ""}` : ""}`;

  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <span className="text-[13px] leading-5 text-ink-2">{label}</span>
        {href ? <ChevronLeft aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-ink-3 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100" /> : null}
      </div>
      {loading ? (
        <div aria-hidden className="mt-2 space-y-2">
          <span className="block h-7 w-28 animate-pulse rounded bg-muted" />
          <span className="block h-3 w-24 animate-pulse rounded bg-muted" />
          <span className="mt-3 block h-8 w-full animate-pulse rounded bg-muted/70" />
        </div>
      ) : (
        <>
          <div className="mt-1.5 flex items-baseline gap-1 whitespace-nowrap" title={unavailable ?? undefined}>
            <bdi className={cn("num font-semibold tracking-tight text-foreground", long ? "text-[24px] leading-8" : "text-[28px] leading-8")}>{text}</bdi>
            {unit && !unavailable && value !== null ? <span className="text-[15px] font-medium text-ink-2">{unit}</span> : null}
          </div>
          <div className="mt-1 min-h-[18px] text-[12px] leading-[18px] text-ink-3">
            {unavailable ? (
              <span>{unavailable}</span>
            ) : d ? (
              <span>
                <span className={cn("num font-medium", TONE[d.tone])}>{d.text}</span> <span className="kpi-comparison">{delta?.compare}</span>
              </span>
            ) : null}
            {note ? <span className={cn("block", d && "mt-0.5")}>{note}</span> : null}
          </div>
          {visual ? <div className="mt-auto pt-3">{visual}</div> : null}
        </>
      )}
    </>
  );

  const shell = cn(
    "group flex min-h-[148px] min-w-0 flex-col rounded-lg border bg-card px-4 pb-3 pt-3.5 transition-colors duration-150",
    href && "hover:border-rule-strong hover:bg-sunken/40",
    tokens.focusRing,
    className,
  );

  if (href && !loading)
    return (
      <Link href={href} aria-label={aria} title={description} className={shell}>
        {body}
      </Link>
    );
  return (
    <div className={shell} aria-busy={loading || undefined} aria-label={loading ? `${label}: טוען` : aria} role="group">
      {body}
    </div>
  );
}
