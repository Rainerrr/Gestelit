"use client";

import { Lock } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import * as fmt from "@/lib/sales/format";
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
  return <span className={cn("tabular-nums", className)}>{fmt.money(value, currency)}</span>;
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
