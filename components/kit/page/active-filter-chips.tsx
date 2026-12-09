"use client";

import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { tokens } from "@/components/kit/tokens";

export type ActiveChip = { key: string; label: string; onRemove: () => void };

/** Removable filter chips with "ניקוי הכל" at the end; hidden when empty. */
export function ActiveFilterChips({ chips, onClearAll, className }: { chips: ActiveChip[]; onClearAll: () => void; className?: string }) {
  if (!chips.length) return null;
  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      {chips.map((chip) => (
        <span key={chip.key} className="inline-flex h-9 items-center gap-1 rounded-full border border-primary/40 bg-primary/10 pe-1 ps-3 text-[13px] text-primary">
          {chip.label}
          {/* H8: 32px visible circle, 44px hit area on phone (the ::before pads the target). */}
          <button type="button" onClick={chip.onRemove} aria-label={`הסרת סינון: ${chip.label}`} className={cn("relative flex h-8 w-8 items-center justify-center rounded-full hover:bg-primary/15 max-lg:before:absolute max-lg:before:-inset-1.5 max-lg:before:content-['']", tokens.focusRing)}>
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        </span>
      ))}
      <button type="button" onClick={onClearAll} className={cn("min-h-11 px-2 text-[13px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline lg:min-h-9 lg:px-1", tokens.focusRing)}>
        ניקוי הכל
      </button>
    </div>
  );
}
