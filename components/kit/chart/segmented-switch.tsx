"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { tokens } from "@/components/kit/tokens";

/**
 * SegmentedSwitch: 2–5 mutually exclusive views in one quiet well (period, "לקוחות · ספקים"). A radiogroup; the
 * selected segment sits on the surface, the rest on the sunken well. Arrow keys move between segments.
 */
export type SegmentedOption<V extends string> = { value: V; label: ReactNode; title?: string };

export function SegmentedSwitch<V extends string>({ options, value, onChange, ariaLabel, size = "sm", className }: {
  options: SegmentedOption<V>[];
  value: V | null;
  onChange: (value: V) => void;
  ariaLabel: string;
  size?: "sm" | "md";
  className?: string;
}) {
  const move = (group: HTMLElement | null, from: number, step: number) => {
    const next = options[(from + step + options.length) % options.length];
    if (next) {
      group?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[options.indexOf(next)]?.focus();
      onChange(next.value);
    }
  };
  return (
    <div role="radiogroup" aria-label={ariaLabel} className={cn("kit-switch inline-flex shrink-0 items-center gap-0.5 rounded-md bg-sunken p-0.5", className)}>
      {options.map((option, index) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected || (value === null && index === 0) ? 0 : -1}
            title={option.title}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => {
              // RTL: ArrowLeft moves forward (to the next segment on the left).
              if (event.key === "ArrowLeft") {
                event.preventDefault();
                move(event.currentTarget.parentElement, index, 1);
              } else if (event.key === "ArrowRight") {
                event.preventDefault();
                move(event.currentTarget.parentElement, index, -1);
              }
            }}
            className={cn(
              "inline-flex items-center whitespace-nowrap rounded-[5px] transition-colors duration-150",
              size === "md" ? "h-8 px-3 text-[13px]" : "h-7 px-2.5 text-[12px]",
              selected ? "bg-card font-medium text-foreground shadow-[0_0_0_1px_hsl(var(--border))]" : "text-ink-2 hover:text-foreground",
              tokens.focusRing,
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
