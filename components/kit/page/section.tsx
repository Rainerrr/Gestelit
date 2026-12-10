"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { InlineError, RefreshingHint } from "@/components/kit/data/states";
import { tokens } from "@/components/kit/tokens";

/**
 * Section (spec §3.3, H5): heading + divider + content. Not a card. Error replaces the children with InlineError.
 * Collapsible sections render the heading as a disclosure button ("▸ …").
 */

export type SectionAction = { label: string; href?: string; onClick?: () => void };

export type SectionProps = {
  title: ReactNode;
  count?: number | null;
  action?: SectionAction;
  refreshing?: boolean;
  error?: string | null;
  onRetry?: () => void;
  footnote?: ReactNode;
  collapsible?: boolean;
  defaultOpen?: boolean;
  /** Controlled open state for collapsible sections (e.g. #ranking opens it). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  id?: string;
  children?: ReactNode;
  className?: string;
  /** Admin list screens (R11 budget): a 32px heading with a tighter gap (about 40px instead of 60). */
  compact?: boolean;
};

export function Section({
  title, count, action, refreshing, error, onRetry, footnote, collapsible, defaultOpen = false, open, onOpenChange, id, children, className, compact,
}: SectionProps) {
  const [innerOpen, setInnerOpen] = useState(defaultOpen);
  const isOpen = collapsible ? (open ?? innerOpen) : true;
  const toggle = () => {
    const next = !isOpen;
    setInnerOpen(next);
    onOpenChange?.(next);
  };
  const headingId = id ? `${id}-title` : undefined;

  const heading = (
    <span className="flex min-w-0 items-baseline gap-1.5">
      <span className={tokens.sectionTitle}>{title}</span>
      {count !== undefined && count !== null ? <span className="text-[13px] tabular-nums text-muted-foreground">({count})</span> : null}
    </span>
  );

  return (
    <section id={id} aria-labelledby={headingId} className={cn("scroll-mt-20", compact ? "space-y-2" : "space-y-3", className)}>
      <div className={cn("flex items-center justify-between gap-3 border-b border-border", compact ? "min-h-8 pb-1" : "min-h-9 pb-2")}>
        {collapsible ? (
          <button type="button" id={headingId} aria-expanded={isOpen} onClick={toggle} className={cn("flex min-h-11 min-w-0 items-center gap-1.5 text-start lg:min-h-9", tokens.focusRing)}>
            {isOpen ? <ChevronDown className="h-4 w-4 shrink-0" aria-hidden /> : <ChevronLeft className="h-4 w-4 shrink-0" aria-hidden />}
            {heading}
          </button>
        ) : (
          <h2 id={headingId} className="min-w-0">{heading}</h2>
        )}
        <div className="flex shrink-0 items-center gap-3">
          {refreshing ? <RefreshingHint /> : null}
          {action && isOpen ? (
            action.href ? (
              <Link href={action.href} className={cn("inline-flex min-h-11 items-center text-[13px] text-primary hover:underline lg:min-h-9", tokens.focusRing)}>{action.label}</Link>
            ) : (
              <button type="button" onClick={action.onClick} className={cn("inline-flex min-h-11 items-center text-[13px] text-primary hover:underline lg:min-h-9", tokens.focusRing)}>{action.label}</button>
            )
          ) : null}
        </div>
      </div>
      {isOpen ? (
        <>
          {error ? <InlineError text={error} onRetry={onRetry} /> : children}
          {footnote ? <div>{footnote}</div> : null}
        </>
      ) : null}
    </section>
  );
}
