"use client";

import { Lock } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import * as fmt from "@/lib/sales/format";
import * as display from "@/lib/format/display";
import { MONEY_LOCKED_TOOLTIP, UNAVAILABLE_TOOLTIP } from "@/lib/sales/labels";

/** Table/list cells (spec §3.3). Locked cells keep the column width: "—" + lock + tooltip (H13). */

export function LockedValue({ tooltip = MONEY_LOCKED_TOOLTIP, className }: { tooltip?: string; className?: string }) {
  return (
    <TooltipProvider delayDuration={200}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} className={cn("inline-flex items-center gap-1 text-muted-foreground", className)} aria-label={tooltip}>
            —<Lock className="h-3 w-3" aria-hidden />
          </span>
        </TooltipTrigger>
        <TooltipContent side="top">{tooltip}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** "—" with the "לא זמין עדיין" tooltip (H11). */
export function UnavailableValue({ className }: { className?: string }) {
  return (
    <span title={UNAVAILABLE_TOOLTIP} aria-label={UNAVAILABLE_TOOLTIP} className={cn("text-muted-foreground", className)}>—</span>
  );
}

export function MoneyCell({ value, currency = "ILS", locked, className }: { value: number | string | null | undefined; currency?: string; locked?: boolean; className?: string }) {
  if (locked) return <LockedValue className={className} />;
  if (value === null || value === undefined || value === "") return <UnavailableValue className={className} />;
  // Isolated LTR, so "1,404 ₪" never flips to "₪ 1,404" inside an RTL row (₪ is a bidi terminator).
  return <bdi dir="ltr" className={cn("tabular-nums whitespace-nowrap", className)}>{fmt.money(value, currency)}</bdi>;
}

export function DateCell({ value, relative, withTime, className }: { value: string | null | undefined; relative?: boolean; withTime?: boolean; className?: string }) {
  if (!value) return <span className={cn("text-muted-foreground", className)}>—</span>;
  const text = relative ? fmt.relative(value) : withTime ? fmt.dateTime(value) : fmt.date(value);
  return (
    <time dateTime={value} title={fmt.dateTime(value)} className={cn("tabular-nums", className)}>{text}</time>
  );
}

/** Job number: no separators, LTR inside RTL rows. */
export function JobNumber({ n, className }: { n: number | string | null | undefined; className?: string }) {
  return <bdi dir="ltr" className={cn("tabular-nums", className)}>{fmt.jobNo(n)}</bdi>;
}

/** Customer code chip. Renders nothing for app-created customers without a code. */
export function CodeChip({ code, className }: { code: number | string | null | undefined; className?: string }) {
  const text = fmt.customerCode(code);
  if (!text) return null;
  return (
    <bdi dir="ltr" className={cn("rounded bg-muted px-1.5 py-0.5 text-[12px] tabular-nums text-muted-foreground", className)}>{text}</bdi>
  );
}

/* ---------- Admin cells (spec §3.3). All values go through lib/format/display.ts and sit in <bdi dir="ltr">. ---------- */

type CellBase = { className?: string; title?: string };

/** "—" for unknown values with the "לא זמין עדיין" tooltip (R5). `reason` overrides the tooltip ("לא סונכרן מ-BINA"). */
export function Dash({ reason = display.UNAVAILABLE, className }: { reason?: string; className?: string }) {
  return (
    <span title={reason} aria-label={reason} className={cn("text-ink-3", className)}>—</span>
  );
}

const isMissing = (value: unknown) => value === null || value === undefined || value === "" || (typeof value === "number" && !Number.isFinite(value));

/** he-IL grouped integer: "1,248". */
export function Num({ value, className, title, reason }: CellBase & { value: number | string | null | undefined; reason?: string }) {
  if (isMissing(value)) return <Dash reason={reason} className={className} />;
  return <bdi dir="ltr" title={title} className={cn("num", className)}>{display.int(value)}</bdi>;
}

/** Money. `precision`: "exact" (0 decimals, aggregates, default) · "line" (2 decimals) · "unit" (2–4) · "short" (phone figures). */
export function Money({ value, currency = "ILS", precision = "exact", className, title, reason }: CellBase & {
  value: number | string | null | undefined;
  currency?: string;
  precision?: "exact" | "line" | "unit" | "short";
  reason?: string;
}) {
  if (isMissing(value)) return <Dash reason={reason} className={className} />;
  const text = precision === "line" ? display.money2(value, currency) : precision === "unit" ? display.unitPrice(value, currency) : precision === "short" ? display.moneyShort(value, currency) : display.money(value, currency);
  return <bdi dir="ltr" title={title ?? (precision === "short" ? display.money(value, currency) : undefined)} className={cn("num whitespace-nowrap", className)}>{text}</bdi>;
}

/** Quantity; the unit belongs in the header, `unit` only for mixed columns. */
export function Qty({ value, unit, className, title, reason }: CellBase & { value: number | string | null | undefined; unit?: string | null; reason?: string }) {
  if (isMissing(value)) return <Dash reason={reason} className={className} />;
  return <bdi dir="ltr" title={title} className={cn("num whitespace-nowrap", className)}>{display.qty(value, unit)}</bdi>;
}

/** Percentage (39 = 39%). */
export function Pct({ value, className, title, reason }: CellBase & { value: number | string | null | undefined; reason?: string }) {
  if (isMissing(value)) return <Dash reason={reason} className={className} />;
  return <bdi dir="ltr" title={title} className={cn("num whitespace-nowrap", className)}>{display.pct(value)}</bdi>;
}

/** "▲ 12%" · "▼ 3". Grey unless `good` declares the polarity. */
export function Delta({ value, kind = "pct", good, className, title }: CellBase & { value: number | null | undefined; kind?: "pct" | "abs"; good?: "up" | "down" }) {
  if (isMissing(value)) return <Dash className={className} />;
  const result = display.delta(value, { kind, good });
  return <bdi dir="ltr" title={title} className={cn("num whitespace-nowrap text-[12px]", result.tone === "neutral" ? "text-muted-foreground" : display.toneTextClass[result.tone], className)}>{result.text}</bdi>;
}

/** Duration "7:42" from minutes (header "(ש:ד)"). */
export function Duration({ minutes, className, title, reason }: CellBase & { minutes: number | null | undefined; reason?: string }) {
  if (isMissing(minutes)) return <Dash reason={reason} className={className} />;
  return <bdi dir="ltr" title={title} className={cn("num", className)}>{display.hm(minutes)}</bdi>;
}

/** IDs: no grouping, LTR, never mono ("91018"). */
export function IdCell({ value, className, title }: CellBase & { value: number | string | null | undefined }) {
  if (isMissing(value)) return <Dash className={className} />;
  return <bdi dir="ltr" title={title} className={cn("num", className)}>{display.id(value)}</bdi>;
}

/** Due cell: "באיחור 5 ימ׳" (red) · "היום" (amber) · "ה׳ 11.12". Sort by the raw date. */
export function DueCell({ value, className, now }: { value: string | number | Date | null | undefined; className?: string; now?: Date }) {
  if (isMissing(value)) return <Dash className={className} />;
  const result = display.due(value, now);
  return (
    <span title={display.date(value)} className={cn("num whitespace-nowrap", display.toneTextClass[result.tone], result.tone !== "neutral" && "font-medium", className)}>
      {result.text}
    </span>
  );
}
