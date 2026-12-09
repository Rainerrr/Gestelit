import type { Tone } from "@/lib/sales/labels";

/**
 * Class-name tokens for the sales UI (spec §3.1). No globals.css edits; primary stays hsl(var(--primary)).
 * Opacity steps the default Tailwind scale lacks (8, 12) use bracket values with the same meaning.
 */
export const tokens = {
  page: "mx-auto w-full max-w-[1120px] px-4 py-4 md:px-6 md:py-5 space-y-6",
  surface: "rounded-lg border bg-card",
  rowDivider: "divide-y divide-border",
  h1: "text-[20px] leading-[26px] md:text-[22px] md:leading-7 font-semibold",
  sectionTitle: "text-[15px] font-semibold",
  meta: "text-[13px] text-muted-foreground",
  kpiValue: "text-[22px] font-semibold tabular-nums",
  kpiLabel: "text-[12px] text-muted-foreground",
  body: "text-[15px] md:text-sm",
  touchTarget: "min-h-11 min-w-11",
  /** Room for the fixed phone bottom tabs (64px + safe area + margin). */
  phoneClearance: "pb-[calc(88px+env(safe-area-inset-bottom))] lg:pb-5",
  /** Chips: h-9 desktop, h-10 phone. */
  chip: "inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[14px] lg:h-9 lg:text-[13px]",
  chipSelected: "border-primary bg-primary/10 text-primary font-medium",
  chipIdle: "border-border bg-background text-foreground hover:bg-accent",
  focusRing: "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background",
  /** Every input ≥16px on phone (no zoom on focus). */
  input: "text-[16px] lg:text-sm",
} as const;

/** Pill/dot/text tones (H14): colour always paired with a text label, never a filled surface for amber/red. */
export const tones: Record<Tone, string> = {
  neutral: "bg-muted text-muted-foreground",
  primary: "bg-primary/10 text-primary",
  danger: "bg-red-500/[0.12] text-red-700 dark:text-red-300",
  warning: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  success: "bg-emerald-500/[0.12] text-emerald-700 dark:text-emerald-300",
  info: "bg-sky-500/[0.12] text-sky-700 dark:text-sky-300",
};

/** Text-only variants (KPI values, relative dates). */
export const toneText: Record<Tone, string> = {
  neutral: "text-foreground",
  primary: "text-primary",
  danger: "text-red-700 dark:text-red-300",
  warning: "text-amber-800 dark:text-amber-300",
  success: "text-emerald-700 dark:text-emerald-300",
  info: "text-sky-700 dark:text-sky-300",
};

/** Solid dots (8px). */
export const toneDot: Record<Tone, string> = {
  neutral: "bg-muted-foreground/60",
  primary: "bg-primary",
  danger: "bg-red-500",
  warning: "bg-amber-500",
  success: "bg-emerald-500",
  info: "bg-sky-500",
};
