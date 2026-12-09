"use client";

import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { OUTCOME_KEYS, outcomeLabel, type OutcomeKey } from "@/lib/sales/labels";
import { tokens } from "@/components/sales/ui/tokens";

/**
 * מה קרה? (spec §4.4, §5): six fixed slots in a 2×3 grid, h-14, outline; selected = primary tint + check.
 * Slot 1 sits at the start (right). A voice suggestion gets a dashed outline until the rep confirms it.
 */
export function OutcomeGrid({ value, type, onSelect, suggested, disabled, labelId }: {
  value: OutcomeKey | null;
  type: string;
  onSelect: (outcome: OutcomeKey) => void;
  suggested?: OutcomeKey | null;
  disabled?: boolean;
  labelId?: string;
}) {
  return (
    <div role="radiogroup" aria-labelledby={labelId} className="grid grid-cols-2 gap-2">
      {OUTCOME_KEYS.map((key) => {
        const selected = value === key;
        const isSuggested = suggested === key && !selected;
        return (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            onClick={() => onSelect(key)}
            className={cn(
              "flex h-14 items-center justify-center gap-1.5 rounded-lg border px-2 text-[15px] transition-colors lg:h-12 lg:text-sm",
              selected ? "border-primary bg-primary/10 font-medium text-primary" : "border-input bg-background hover:bg-accent",
              isSuggested && "border-2 border-dashed border-primary",
              tokens.focusRing,
            )}
          >
            {selected ? <Check className="h-4 w-4 shrink-0" aria-hidden /> : null}
            <span className="truncate">{outcomeLabel(key, type)}</span>
          </button>
        );
      })}
    </div>
  );
}
