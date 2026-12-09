"use client";

import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { CHANNEL_TYPES, EVENT_TYPES, type ChannelType } from "@/lib/sales/labels";
import { tokens } from "@/components/sales/ui/tokens";

/**
 * סוג: segmented שיחה · פגישה · מייל (spec §4.4), h-12 on phone. Call is the start (right) segment.
 * A legacy type on an edited row shows no selected segment until the rep picks one.
 */
export function TypeSegment({ value, onChange, disabled, labelId }: {
  value: string;
  onChange: (type: ChannelType) => void;
  disabled?: boolean;
  labelId?: string;
}) {
  return (
    <div role="radiogroup" aria-labelledby={labelId} className="grid grid-cols-3 gap-1 rounded-lg border bg-muted/40 p-1">
      {CHANNEL_TYPES.map((type) => {
        const selected = value === type;
        return (
          <button
            key={type}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            onClick={() => onChange(type)}
            className={cn(
              "flex h-12 items-center justify-center gap-1.5 rounded-md text-[15px] transition-colors lg:h-10 lg:text-sm",
              // Selected = primary tint (not a fill): the send button stays the screen's only filled purple (H2).
              selected ? "bg-background font-medium text-primary shadow-sm ring-1 ring-primary/40" : "text-foreground hover:bg-background",
              tokens.focusRing,
            )}
          >
            {selected ? <Check className="h-4 w-4" aria-hidden /> : null}
            {EVENT_TYPES[type].label}
          </button>
        );
      })}
    </div>
  );
}
