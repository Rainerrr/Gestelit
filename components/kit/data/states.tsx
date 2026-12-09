"use client";

import type { ReactNode } from "react";
import { Info, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { tokens } from "@/components/kit/tokens";

/** One visual language for empty / error / loading states (sales H10, admin spec §3.3). */

export type EmptyLineProps = {
  /** One sentence that says why it is empty ("nothing happened" vs "nothing reported"). */
  text: ReactNode;
  /** At most one link or button. */
  action?: ReactNode;
  /** Ignored: no icon discs (kill list). Kept so old EmptyState callers compile. */
  icon?: ReactNode;
  className?: string;
};

/** EmptyLine: one 13px ink-3 sentence + at most one link, inside the surface. No icon, no cheerful copy. */
export function EmptyLine({ text, action, className }: EmptyLineProps) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-4 text-[13px] leading-5 text-ink-3", className)}>
      <p>{text}</p>
      {action ? <div className="flex flex-wrap items-center gap-2 text-[13px]">{action}</div> : null}
    </div>
  );
}

/** Alias of EmptyLine (spec §1.7). */
export const EmptyState = EmptyLine;

/** Inline error in the failing section only: "לא הצלחנו לטעון. [נסה שוב]". */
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

type SkeletonVariant = "table" | "item" | "compact" | "line" | "row";

const bar = "animate-pulse rounded bg-muted";

export function SkeletonRows({ count = 8, variant = "item", className }: { count?: number; variant?: SkeletonVariant; className?: string }) {
  return (
    <div aria-hidden className={cn(variant === "line" ? "space-y-2" : tokens.rowDivider, className)}>
      {Array.from({ length: count }, (_, index) => {
        if (variant === "row")
          return (
            <div key={index} className="flex h-9 items-center gap-4 px-3">
              <span className={cn(bar, "h-2.5 w-16")} />
              <span className={cn(bar, "h-2.5 w-40")} />
              <span className={cn(bar, "h-2.5 flex-1")} />
              <span className={cn(bar, "h-2.5 w-14")} />
            </div>
          );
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
