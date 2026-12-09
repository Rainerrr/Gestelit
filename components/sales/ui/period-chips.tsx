"use client";

import { useEffect, useRef, useState } from "react";
import type { DateRange } from "react-day-picker";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { dateKey, HebrewCalendar } from "@/components/ui/hebrew-calendar";
import { cn } from "@/lib/utils";
import { DEFAULT_PERIOD_PRESETS, PERIODS, type Period } from "@/lib/sales/labels";
import { shortDate } from "@/lib/sales/format";
import { useIsDesktop } from "./use-breakpoint";
import { tokens } from "./tokens";

/**
 * Period chips (spec §3.3). Right → left: היום · אתמול · שבוע · חודש · 90 יום · שנה · טווח….
 * "טווח…" opens the Hebrew range calendar (Sunday first) in a Popover on desktop / bottom Sheet on phone;
 * the chip then reads "1.11–30.11". On phone the row scrolls horizontally (the only allowed horizontal scroller).
 */

export type PeriodChange = { period: Period; from?: string | null; to?: string | null };

const parse = (value?: string | null) => (value ? new Date(`${value}T12:00:00`) : undefined);

export function PeriodChips({ value, presets = DEFAULT_PERIOD_PRESETS, from, to, onChange, className }: {
  /** null = no chip selected (e.g. a due link with no date window). */
  value: Period | null;
  presets?: readonly Period[];
  from?: string | null;
  to?: string | null;
  onChange: (change: PeriodChange) => void;
  className?: string;
}) {
  const isDesktop = useIsDesktop();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DateRange | undefined>(undefined);
  const [month, setMonth] = useState<Date>(new Date());
  const rowRef = useRef<HTMLDivElement>(null);

  // On phone the row scrolls: bring the selected chip into view (a custom range from a link sits at the far end).
  // Scrolls only the row, never the page.
  useEffect(() => {
    const row = rowRef.current;
    const chip = row?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (!row || !chip || row.scrollWidth <= row.clientWidth) return;
    const pad = 16;
    const box = row.getBoundingClientRect();
    const rect = chip.getBoundingClientRect();
    const delta = rect.left < box.left + pad ? rect.left - box.left - pad : rect.right > box.right - pad ? rect.right - box.right + pad : 0;
    if (delta) row.scrollBy({ left: delta });
  }, [value, from, to, isDesktop]);

  const openCustom = () => {
    const range = from ? { from: parse(from), to: parse(to ?? from) } : undefined;
    setDraft(range);
    setMonth(range?.from ?? new Date());
    setOpen(true);
  };

  const apply = () => {
    if (!draft?.from) return;
    onChange({ period: "custom", from: dateKey(draft.from), to: dateKey(draft.to ?? draft.from) });
    setOpen(false);
  };

  const today = new Date();
  today.setHours(23, 59, 59, 999);

  const picker = (
    <div dir="rtl" className="space-y-3">
      <HebrewCalendar mode="range" month={month} onMonthChange={setMonth} selected={draft} onSelect={setDraft} disabled={{ after: today }} />
      <div className="flex items-center justify-between gap-2 border-t pt-3">
        <Button variant="ghost" onClick={() => setDraft(undefined)}>נקה</Button>
        <Button onClick={apply} disabled={!draft?.from}>הצגת התקופה</Button>
      </div>
    </div>
  );

  const customLabel = value === "custom" && from ? `${shortDate(from)}–${shortDate(to ?? from)}` : PERIODS.custom;

  return (
    <Popover open={Boolean(isDesktop) && open} onOpenChange={setOpen}>
      <div
        ref={rowRef}
        role="radiogroup"
        aria-label="תקופה"
        className={cn("-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0", className)}
      >
        {presets.map((preset) => {
          const selected = preset === value;
          const chip = (
            <button
              key={preset}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => (preset === "custom" ? openCustom() : onChange({ period: preset }))}
              className={cn(tokens.chip, tokens.focusRing, selected ? tokens.chipSelected : tokens.chipIdle)}
            >
              {preset === "custom" ? customLabel : PERIODS[preset]}
            </button>
          );
          return preset === "custom" ? <PopoverAnchor asChild key={preset}>{chip}</PopoverAnchor> : chip;
        })}
      </div>
      <PopoverContent dir="rtl" align="start" collisionPadding={12} className="w-auto rounded-xl p-4">{picker}</PopoverContent>
      {isDesktop === false ? (
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent side="bottom" dir="rtl" className="rounded-t-2xl">
            <SheetTitle className="mb-3 text-[16px]">בחירת טווח</SheetTitle>
            <div className="flex justify-center">{picker}</div>
          </SheetContent>
        </Sheet>
      ) : null}
    </Popover>
  );
}
