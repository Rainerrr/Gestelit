"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { resultsText } from "@/lib/sales/format";
import { useIsDesktop } from "@/components/kit/use-breakpoint";

/**
 * Secondary filters (spec §3.3). Popover on desktop (anchored to `trigger` when given, else a left side sheet),
 * bottom Sheet on phone. Filters apply live; footer "[נקה] [הצג {n} תוצאות]" (the latter only closes).
 */
export function FilterSheet({ open, onOpenChange, title, children, resultCount, onClear, trigger }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: ReactNode;
  resultCount?: number;
  onClear: () => void;
  /** The element that opens it (FilterMoreButton). Needed for the desktop popover. */
  trigger?: ReactNode;
}) {
  const isDesktop = useIsDesktop();

  const footer = (
    <div className="flex items-center justify-between gap-2 border-t bg-popover pt-3">
      <Button variant="ghost" onClick={onClear}>נקה</Button>
      <Button variant="outline" onClick={() => onOpenChange(false)}>
        {resultCount === undefined ? "הצג תוצאות" : resultCount === 0 ? "אין תוצאות" : `הצג ${resultsText(resultCount)}`}
      </Button>
    </div>
  );

  if (isDesktop && trigger) {
    return (
      <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverTrigger asChild>{trigger}</PopoverTrigger>
        <PopoverContent dir="rtl" align="start" collisionPadding={12} className="flex max-h-[min(70dvh,var(--radix-popover-content-available-height))] w-[360px] flex-col gap-3 p-4">
          <p className="text-[15px] font-semibold">{title}</p>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">{children}</div>
          {footer}
        </PopoverContent>
      </Popover>
    );
  }

  return (
    <>
      {trigger ? <span onClickCapture={() => onOpenChange(true)} className="contents">{trigger}</span> : null}
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          side={isDesktop ? "left" : "bottom"}
          dir="rtl"
          className={isDesktop ? "flex w-full flex-col gap-4 sm:max-w-[380px]" : "flex max-h-[85dvh] flex-col gap-4 rounded-t-2xl"}
        >
          <SheetTitle className="text-[16px]">{title}</SheetTitle>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">{children}</div>
          {footer}
        </SheetContent>
      </Sheet>
    </>
  );
}
