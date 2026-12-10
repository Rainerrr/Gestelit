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
import { useIsDesktop } from "@/components/kit/use-breakpoint";
import { tokens } from "@/components/kit/tokens";

/**
 * Period chips (spec §3.3). Right → left: היום · אתמול · שבוע · חודש · 90 יום · שנה · טווח….
 * "טווח…" opens the Hebrew range calendar (Sunday first) in a Popover on desktop / bottom Sheet on phone;
 * the chip then reads "1.11–30.11". On phone the row scrolls horizontally (the only allowed horizontal scroller).
 */

export type PeriodChange<P extends string = Period> = { period: P; from?: string | null; to?: string | null };

/* ---------- Portal (admin / purchasing) presets, identical app-wide (admin spec §1.7) ---------- */

export type PortalPeriod = "today" | "7d" | "month" | "quarter" | "ytd" | "12m" | "custom";
export const PORTAL_PERIODS: Record<PortalPeriod, string> = {
  today: "היום",
  "7d": "7 ימים",
  month: "חודש",
  quarter: "רבעון",
  ytd: "מתחילת השנה",
  "12m": "12 חודשים",
  custom: "טווח תאריכים",
};
export const PORTAL_PERIOD_PRESETS: readonly PortalPeriod[] = ["today", "7d", "month", "quarter", "ytd", "12m", "custom"];

export const isPortalPeriod = (value: unknown): value is PortalPeriod => typeof value === "string" && value in PORTAL_PERIODS;

/** Israel calendar "YYYY-MM-DD" for a date. */
const israelDay = (at: Date) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(at);

/**
 * The date window of a portal period, inclusive, Israel days: today · last 7 days · this month · this quarter ·
 * year to date · last 12 months. `custom` returns the given from/to.
 */
export function portalPeriodRange(period: PortalPeriod, now: Date = new Date(), custom?: { from?: string | null; to?: string | null }) {
  const to = israelDay(now);
  const [y, m] = to.split("-").map(Number);
  const pad = (n: number) => String(n).padStart(2, "0");
  const minusDays = (days: number) => israelDay(new Date(now.getTime() - days * 86_400_000));
  switch (period) {
    case "today": return { from: to, to };
    case "7d": return { from: minusDays(6), to };
    case "month": return { from: `${y}-${pad(m)}-01`, to };
    case "quarter": return { from: `${y}-${pad(Math.floor((m - 1) / 3) * 3 + 1)}-01`, to };
    case "ytd": return { from: `${y}-01-01`, to };
    case "12m": {
      const start = new Date(Date.UTC(y - 1, m - 1, Number(to.slice(8)) + 1));
      return { from: start.toISOString().slice(0, 10), to };
    }
    default: return { from: custom?.from ?? to, to: custom?.to ?? custom?.from ?? to };
  }
}

const parse = (value?: string | null) => (value ? new Date(`${value}T12:00:00`) : undefined);

export function PeriodChips<P extends string = Period>({ value, presets = DEFAULT_PERIOD_PRESETS as unknown as readonly P[], labels = PERIODS as unknown as Record<P, string>, from, to, onChange, className, disabledPresets, allLabel, onAll, size }: {
  /** null = no chip selected (e.g. a due link with no date window). */
  value: P | null;
  presets?: readonly P[];
  /** Chip labels (default: the sales PERIODS). Portal pages pass PORTAL_PERIODS with PORTAL_PERIOD_PRESETS. */
  labels?: Record<P, string>;
  from?: string | null;
  to?: string | null;
  onChange: (change: PeriodChange<P>) => void;
  className?: string;
  /**
   * Presets the page's data cannot serve: shown disabled with the reason as a tooltip, never dropped, so the set
   * stays identical app-wide (§1.7). { today: "התלונות נספרות לפי חודש" }.
   */
  disabledPresets?: Partial<Record<P, string>>;
  /** An explicit "הכל" chip before the presets (selected when value is null), e.g. an all-time list. */
  allLabel?: string;
  onAll?: () => void;
  /** compact = 32px chips for the 44px toolbar row (default for the portal presets); default = sales size. */
  size?: "default" | "compact";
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
    onChange({ period: "custom" as P, from: dateKey(draft.from), to: dateKey(draft.to ?? draft.from) });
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

  const customLabel = value === "custom" && from ? `${shortDate(from)}–${shortDate(to ?? from)}` : labels["custom" as P] ?? PERIODS.custom;
  const compact = (size ?? (labels === (PORTAL_PERIODS as unknown) ? "compact" : "default")) === "compact";
  const chipClass = compact
    ? "inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-3 text-[14px] lg:h-8 lg:px-2.5 lg:text-[13px]"
    : tokens.chip;

  return (
    <Popover open={Boolean(isDesktop) && open} onOpenChange={setOpen}>
      <div
        ref={rowRef}
        role="radiogroup"
        aria-label="תקופה"
        className={cn(
          "-mx-4 flex overflow-x-auto px-4 pb-1 [scrollbar-width:none] lg:mx-0 lg:px-0",
          compact ? "gap-1.5 lg:pb-0" : "gap-2 lg:flex-wrap lg:overflow-visible",
          className,
        )}
      >
        {allLabel && onAll ? (
          <button
            type="button"
            role="radio"
            aria-checked={value === null}
            onClick={onAll}
            className={cn(chipClass, tokens.focusRing, value === null ? tokens.chipSelected : tokens.chipIdle)}
          >
            {allLabel}
          </button>
        ) : null}
        {presets.map((preset) => {
          const selected = preset === value;
          const disabledReason = disabledPresets?.[preset];
          const chip = (
            <button
              key={preset}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={Boolean(disabledReason)}
              title={disabledReason || undefined}
              onClick={() => (preset === "custom" ? openCustom() : onChange({ period: preset }))}
              className={cn(chipClass, tokens.focusRing, selected ? tokens.chipSelected : tokens.chipIdle, disabledReason && "cursor-not-allowed opacity-50 hover:bg-background")}
            >
              {preset === "custom" ? customLabel : labels[preset]}
            </button>
          );
          return preset === "custom" ? <PopoverAnchor asChild key={preset}>{chip}</PopoverAnchor> : chip;
        })}
      </div>
      <PopoverContent dir="rtl" align="start" collisionPadding={12} className="w-auto rounded-lg p-4">{picker}</PopoverContent>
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
