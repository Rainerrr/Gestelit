"use client";

import { cn } from "@/lib/utils";
import { tokens } from "@/components/sales/ui/tokens";
import type { CustomerSection } from "./customer-kpis";

/**
 * Phone segments of the customer page (spec §4.7, full mode only): היסטוריה · עבודות · הצעות · עוד, start → end.
 * Sticky under the 52px phone header, four equal 44px parts that fit at 390. The selected part uses the chip-selected
 * style (outline tint, not a filled surface) so the page's filled "דווח" stays the only solid primary (H2).
 */

const SEGMENTS: { key: CustomerSection; label: string }[] = [
  { key: "history", label: "היסטוריה" },
  { key: "jobs", label: "עבודות" },
  { key: "quotes", label: "הצעות" },
  { key: "more", label: "עוד" },
];

export function CustomerPhoneSegments({ value, onChange, counts }: {
  value: CustomerSection;
  onChange: (value: CustomerSection) => void;
  counts: Partial<Record<CustomerSection, number | null>>;
}) {
  return (
    <div className="sticky top-[52px] z-20 -mx-4 bg-background/95 px-4 py-2 backdrop-blur">
      <div role="tablist" aria-label="חלקי כרטיס הלקוח" className="grid grid-cols-4 gap-0.5 rounded-md border border-input bg-background p-0.5">
        {SEGMENTS.map((segment) => {
          const selected = segment.key === value;
          const count = counts[segment.key];
          return (
            <button
              key={segment.key}
              type="button"
              role="tab"
              id={`segment-${segment.key}`}
              aria-selected={selected}
              aria-controls={`segment-panel-${segment.key}`}
              onClick={() => !selected && onChange(segment.key)}
              className={cn(
                "flex h-11 min-w-0 items-center justify-center gap-1 rounded border px-1 text-[14px] transition-colors",
                tokens.focusRing,
                selected ? tokens.chipSelected : "border-transparent text-foreground hover:bg-accent",
              )}
            >
              <span className="truncate">{segment.label}</span>
              {count ? <span className={cn("tabular-nums text-[12px]", selected ? "text-primary" : "text-muted-foreground")}>{count}</span> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
