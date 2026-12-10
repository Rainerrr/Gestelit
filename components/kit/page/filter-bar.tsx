"use client";

import { forwardRef, type ReactNode } from "react";
import { SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { RefreshingHint } from "@/components/kit/data/states";

/**
 * Filter bar (spec §3.3, H6/H12). Period chips on their own row above; then, start → end:
 * scope · customer · "סינון (n)" · trailing ("מרענן…").
 */

/** The "סינון (n)" button. Pass it as FilterSheet's `trigger` and the sheet as FilterBar's `moreSlot` for a desktop popover. */
export const FilterMoreButton = forwardRef<HTMLButtonElement, { count?: number; onClick?: () => void; className?: string }>(
  ({ count = 0, onClick, className, ...rest }, ref) => (
    <Button ref={ref} type="button" variant="outline" onClick={onClick} className={cn("h-10 shrink-0 gap-1.5 text-[14px] lg:h-9 lg:text-[13px]", count > 0 && "border-primary/50 text-primary", className)} {...rest}>
      <SlidersHorizontal aria-hidden />
      {count > 0 ? `סינון (${count})` : "סינון"}
    </Button>
  ),
);
FilterMoreButton.displayName = "FilterMoreButton";

export function FilterBar({ scope, period, customer, moreCount, onMore, moreSlot, refreshing, trailing, className }: {
  scope?: ReactNode;
  period?: ReactNode;
  customer?: ReactNode;
  moreCount?: number;
  onMore?: () => void;
  /** Replaces the default "סינון (n)" button (e.g. a FilterSheet with its own trigger). */
  moreSlot?: ReactNode;
  refreshing?: boolean;
  trailing?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("space-y-3", className)}>
      {period ? <div>{period}</div> : null}
      <div className="flex flex-wrap items-center gap-2">
        {scope}
        {customer ? <div className="min-w-0 flex-1 sm:max-w-[320px]">{customer}</div> : null}
        {moreSlot ?? (onMore ? <FilterMoreButton count={moreCount} onClick={onMore} /> : null)}
        {refreshing ? <RefreshingHint /> : null}
        {trailing}
      </div>
    </div>
  );
}
