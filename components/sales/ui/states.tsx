"use client";

import type { ReactNode } from "react";
import { Info, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { tokens } from "./tokens";

/** One visual language for empty / error / loading states (spec H10). */

export function EmptyState({ icon, text, action, className }: { icon?: ReactNode; text: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col items-center gap-3 px-4 py-8 text-center", className)}>
      {icon ? <span className="text-muted-foreground [&_svg]:size-6" aria-hidden>{icon}</span> : null}
      <p className="text-[15px] text-muted-foreground md:text-sm">{text}</p>
      {action ? <div className="flex flex-wrap items-center justify-center gap-2">{action}</div> : null}
    </div>
  );
}

export function InlineError({ text = "לא הצלחנו לטעון.", onRetry, className }: { text?: ReactNode; onRetry?: () => void; className?: string }) {
  return (
    <div role="alert" className={cn("flex flex-wrap items-center gap-2 py-3 text-[14px] text-foreground", className)}>
      <span>{text}</span>
      {onRetry ? (
        <Button variant="link" size="sm" className="h-auto p-0 text-[14px]" onClick={onRetry}>נסה שוב</Button>
      ) : null}
    </div>
  );
}

type SkeletonVariant = "table" | "item" | "compact" | "line";

const bar = "animate-pulse rounded bg-muted";

export function SkeletonRows({ count = 8, variant = "item", className }: { count?: number; variant?: SkeletonVariant; className?: string }) {
  return (
    <div aria-hidden className={cn(variant === "line" ? "space-y-2" : tokens.rowDivider, className)}>
      {Array.from({ length: count }, (_, index) => {
        if (variant === "table")
          return (
            <div key={index} className="flex h-11 items-center gap-4 px-3">
              <span className={cn(bar, "h-3 w-20")} />
              <span className={cn(bar, "h-3 w-32")} />
              <span className={cn(bar, "h-3 flex-1")} />
              <span className={cn(bar, "h-3 w-16")} />
            </div>
          );
        if (variant === "compact")
          return (
            <div key={index} className="flex h-10 items-center gap-3 px-3">
              <span className={cn(bar, "h-3 w-24")} />
              <span className={cn(bar, "h-3 flex-1")} />
            </div>
          );
        if (variant === "line") return <span key={index} className={cn(bar, "block h-3 w-full")} />;
        return (
          <div key={index} className="space-y-2 px-3 py-3.5">
            <span className={cn(bar, "block h-3.5 w-1/2")} />
            <span className={cn(bar, "block h-3 w-3/4")} />
          </div>
        );
      })}
    </div>
  );
}

export function RefreshingHint({ className }: { className?: string }) {
  return (
    <span role="status" className={cn("inline-flex items-center gap-1 text-[12px] text-muted-foreground", className)}>
      <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
      מרענן…
    </span>
  );
}

/** Muted 12px footnote under a section; `info` adds an ⓘ popover with the longer text. */
export function Footnote({ children, info, className }: { children: ReactNode; info?: ReactNode; className?: string }) {
  return (
    <p className={cn("flex items-start gap-1.5 text-[12px] leading-5 text-muted-foreground", className)}>
      {info ? (
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" aria-label="מידע נוסף" className={cn("mt-0.5 shrink-0 rounded-full", tokens.focusRing)}>
              <Info className="h-3.5 w-3.5" />
            </button>
          </PopoverTrigger>
          <PopoverContent dir="rtl" align="start" className="max-w-xs text-[13px] leading-5">{info}</PopoverContent>
        </Popover>
      ) : (
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
      )}
      <span>{children}</span>
    </p>
  );
}
