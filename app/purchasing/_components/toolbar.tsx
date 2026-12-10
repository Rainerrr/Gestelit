"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { CalendarRange, ListFilter, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { PORTAL_PERIODS, PeriodChips, portalPeriodRange, type PeriodChange, type PortalPeriod } from "@/components/kit/page/period-chips";
import { defaultPaperRange } from "@/lib/paper/summary";
import { useIsDesktop } from "@/components/kit/use-breakpoint";
import { shortDate } from "@/lib/format/display";
import { cn } from "@/lib/utils";
import { tokens } from "@/components/kit/tokens";

/**
 * Toolbar pieces for the purchasing screens (spec §3.5: one 44px row at 1093). Native selects (h-8, 16px on phone),
 * a period button that opens the app-wide preset chips, and a search box that applies on Enter or after a pause.
 */

/**
 * One period set for רכש and נייר (§8 "Paper: the same presets"): the app-wide portal presets plus "5 שנים", the
 * paper default and the multi-year window both screens can use (1 January four years ago to today).
 */
export type PurchasingPeriod = Exclude<PortalPeriod, "custom"> | "5y" | "custom";
export const PURCHASING_PERIOD_PRESETS: readonly PurchasingPeriod[] = ["today", "7d", "month", "quarter", "ytd", "12m", "5y", "custom"];
export const PURCHASING_PERIODS: Record<PurchasingPeriod, string> = { ...PORTAL_PERIODS, "5y": "5 שנים" };
export function purchasingPeriodRange(period: Exclude<PurchasingPeriod, "custom">) {
  return period === "5y" ? defaultPaperRange() : portalPeriodRange(period);
}

export const toolbarControl = "h-8 rounded-md border border-input bg-card px-2 text-[16px] lg:text-[13px] text-foreground";

export function ToolbarSelect<V extends string>({ label, value, options, onChange, className, placeholder }: {
  label: string;
  value: V | "";
  options: { value: V; label: string }[];
  onChange: (value: V | "") => void;
  /** First option = no filter ("כל הספקים"). Omit for a required choice. */
  placeholder?: string;
  className?: string;
}) {
  return (
    <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value as V | "")} className={cn(toolbarControl, "max-w-[220px]", tokens.focusRing, className)}>
      {placeholder !== undefined ? <option value="">{placeholder}</option> : null}
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  );
}

/** The search box: Enter applies at once, typing applies after 600 ms (B4); the results stay while refetching. */
export function SearchBox({ value, onApply, placeholder, label = "חיפוש", prefix, autoFocus, className }: {
  value: string;
  onApply: (value: string) => void;
  placeholder: string;
  label?: string;
  /** A "search in" select placed inside the same control, at the start. */
  prefix?: ReactNode;
  autoFocus?: boolean;
  className?: string;
}) {
  const [draft, setDraft] = useState(value);
  // An outside change of the value (a link, the global search) replaces the draft; our own apply does not.
  const [seen, setSeen] = useState(value);
  const [sent, setSent] = useState<string | null>(null);
  if (value !== seen) {
    setSeen(value);
    if (value !== sent) setDraft(value);
  }
  const inputRef = useRef<HTMLInputElement>(null);
  const isDesktop = useIsDesktop();

  useEffect(() => {
    if (draft.trim() === value.trim()) return;
    const timer = setTimeout(() => {
      setSent(draft.trim());
      onApply(draft.trim());
    }, 600);
    return () => clearTimeout(timer);
  }, [draft, value, onApply]);

  // Landing focus on desktop only (a phone would pop the keyboard over the list).
  useEffect(() => {
    if (autoFocus && isDesktop) inputRef.current?.focus({ preventScroll: true });
  }, [autoFocus, isDesktop]);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    setSent(draft.trim());
    onApply(draft.trim());
  };

  return (
    <form role="search" onSubmit={handleSubmit} className={cn("flex h-8 min-w-0 items-stretch rounded-md border border-input bg-card focus-within:ring-2 focus-within:ring-ring", className)}>
      {prefix}
      <span className="flex min-w-0 flex-1 items-center gap-1.5 px-2">
        <Search className="h-4 w-4 shrink-0 text-ink-3" aria-hidden />
        <input
          ref={inputRef}
          type="search"
          aria-label={label}
          value={draft}
          enterKeyHint="search"
          placeholder={placeholder}
          onChange={(event) => setDraft(event.target.value)}
          className="min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-ink-3 lg:text-[13px]"
        />
      </span>
    </form>
  );
}

/** A select that sits inside SearchBox ("חיפוש ב: פריט ▾"). */
export function SearchInSelect<V extends string>({ value, options, onChange }: { value: V; options: { value: V; label: string }[]; onChange: (value: V) => void }) {
  return (
    <select
      aria-label="חיפוש לפי"
      value={value}
      onChange={(event) => onChange(event.target.value as V)}
      className="h-full shrink-0 rounded-s-md border-e border-input bg-sunken px-2 text-[16px] text-foreground outline-none lg:text-[13px]"
    >
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  );
}

/** "תקופה: מתחילת השנה ▾" opening the period chips (keeps the toolbar to one row at 1093). */
export function PeriodPicker<P extends string>({ value, labels, presets, from, to, onChange }: {
  value: P | null;
  labels: Record<P, string>;
  presets: readonly P[];
  from?: string | null;
  to?: string | null;
  onChange: (change: PeriodChange<P>) => void;
}) {
  const [open, setOpen] = useState(false);
  const current = value === ("custom" as P) && from ? `${shortDate(from)}–${shortDate(to ?? from)}` : value ? labels[value] : "תקופה";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="h-8 shrink-0 gap-1.5 px-2.5 text-[13px] font-normal" aria-label={`תקופה: ${current}`}>
          <CalendarRange className="h-4 w-4 text-ink-3" aria-hidden />
          <bdi dir={value === ("custom" as P) && from ? "ltr" : undefined} className="num">{current}</bdi>
        </Button>
      </PopoverTrigger>
      <PopoverContent dir="rtl" align="start" collisionPadding={12} className="w-[min(92vw,420px)] p-3">
        <PeriodChips<P>
          value={value}
          presets={presets}
          labels={labels}
          from={from}
          to={to}
          className="lg:flex-wrap"
          onChange={(change) => {
            onChange(change);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** "סינון (n)": the less-used selects in a popover, so the toolbar stays one row at 1093 (spec §3.5). */
export function FilterPopover({ count, children, className }: { count: number; children: ReactNode; className?: string }) {
  const label = count ? `סינון (${count})` : "סינון";
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" aria-label={label} className={cn("h-8 shrink-0 gap-1.5 px-2.5 text-[13px] font-normal", count > 0 && "border-primary/50 text-primary", className)}>
          <ListFilter className="h-4 w-4 text-ink-3" aria-hidden />
          <span className="num">{label}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent dir="rtl" align="start" collisionPadding={12} className="w-64 space-y-3 p-3">
        {children}
      </PopoverContent>
    </Popover>
  );
}

/**
 * The toolbar row: wraps on phone, one row from lg. From lg the row is its 32px controls and the page's 8px gaps
 * above and below make the 44–48px band (§3.5); a 44px box plus the gaps would push the first row past 270 at 1093.
 */
export function Toolbar({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("flex min-h-11 flex-wrap items-center gap-2 lg:min-h-8", className)}>{children}</div>;
}
