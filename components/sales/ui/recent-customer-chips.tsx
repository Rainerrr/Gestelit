"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useRecentCustomers } from "@/lib/sales/data/recent-customers";
import type { Hit } from "@/lib/sales/data/search";
import { tokens } from "./tokens";

/** Long names lose a trailing "(…)" rather than being cut inside it ("סדנת הכריכה הקטנה (…" reads broken in RTL). */
const CHIP_CHARS = 24;
const chipName = (name: string) => {
  if (name.length <= CHIP_CHARS) return name;
  const base = name.replace(/\s*\([^()]*\)\s*$/, "").trim();
  return base || name;
};

/**
 * Recent customer chips (spec §3.3): one tap → a pre-filled report. Horizontal scroll on phone, wraps on desktop.
 * `leading` chips come before the customers (the start/right in RTL, visible on phone without scrolling: 🎙 and
 * "לקוח אחר…" on Today); `trailing` chips come after them (the end/left).
 */
export function RecentCustomerChips({ onPick, max = 6, leading, trailing, label, className }: {
  onPick: (hit: Hit) => void;
  max?: number;
  leading?: ReactNode;
  trailing?: ReactNode;
  /** Optional leading label, e.g. "דווח על:". */
  label?: ReactNode;
  className?: string;
}) {
  const { customers, loading } = useRecentCustomers(max);
  return (
    // Desktop: the label sits on the first chip line (items-start + chip height), even when long names wrap the chips.
    <div className={cn("space-y-2 lg:flex lg:items-start lg:gap-3 lg:space-y-0", className)}>
      {label ? <span className="block shrink-0 text-[13px] text-muted-foreground lg:flex lg:h-9 lg:items-center">{label}</span> : null}
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0 lg:pb-0">
        {leading}
        {loading ? (
          Array.from({ length: 3 }, (_, index) => <span key={index} aria-hidden className={cn(tokens.chip, "w-24 animate-pulse border-transparent bg-muted")} />)
        ) : customers.length === 0 ? (
          <span className="flex h-10 items-center text-[13px] text-muted-foreground lg:h-9">עדיין אין לקוחות אחרונים. חפשו לקוח.</span>
        ) : (
          customers.map((hit) => (
            <button
              key={hit.client_ref}
              type="button"
              onClick={() => onPick(hit)}
              aria-label={`דיווח על ${hit.name}`}
              title={hit.name}
              className={cn(tokens.chip, tokens.chipIdle, tokens.focusRing, "max-w-[200px] lg:max-w-[220px]")}
            >
              <span className="truncate">{chipName(hit.name)}</span>
            </button>
          ))
        )}
        {trailing}
      </div>
    </div>
  );
}
