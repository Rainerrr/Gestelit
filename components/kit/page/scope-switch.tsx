"use client";

import { cn } from "@/lib/utils";
import { tokens } from "@/components/kit/tokens";

/** Segmented scope control (spec §3.3, H12). Renders nothing with fewer than 2 options. */
export function ScopeSwitch<V extends string>({ options, value, onChange, ariaLabel = "תצוגה", className, size = "default" }: {
  options: { value: V; label: string }[];
  value: V;
  onChange: (value: V) => void;
  ariaLabel?: string;
  className?: string;
  /** sm = h-8 (toolbars, GroupBySwitch). */
  size?: "default" | "sm";
}) {
  if (options.length < 2) return null;
  return (
    <div role="radiogroup" aria-label={ariaLabel} className={cn("inline-flex shrink-0 items-stretch rounded-md border border-input bg-card p-0.5", size === "sm" ? "h-8" : "h-10 lg:h-9", className)}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => !selected && onChange(option.value)}
            className={cn(
              "whitespace-nowrap rounded px-3 text-[14px] transition-colors lg:text-[13px]",
              tokens.focusRing,
              // Same light selected look as a selected chip (H2: a scope switch is never a second filled button).
              selected ? "bg-primary-tint font-medium text-primary ring-1 ring-inset ring-primary/50" : "text-foreground hover:bg-sunken",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
