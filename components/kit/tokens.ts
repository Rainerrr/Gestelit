import type { Tone } from "@/lib/sales/labels";

/**
 * Class-name tokens shared by the portal kit (admin UX spec §1.3–1.4, sales spec §3.1).
 * Colours come from the CSS variables in app/globals.css: purple for action, late/due/ok for meaning only.
 */
export const tokens = {
  page: "mx-auto w-full max-w-[1120px] px-4 py-4 md:px-6 md:py-5 space-y-6",
  surface: "kit-sheet border bg-card",
  rowDivider: "divide-y divide-border",
  h1: "text-[22px] leading-7 md:text-[27px] md:leading-8 font-semibold tracking-tight",
  sectionTitle: "text-base font-semibold",
  meta: "text-[13px] text-muted-foreground",
  kpiValue: "text-[20px] font-semibold num",
  kpiLabel: "text-[12px] text-muted-foreground",
  body: "text-[15px] md:text-sm",
  touchTarget: "min-h-11 min-w-11",
  /** Room for the fixed phone bottom tabs (64px + safe area + margin). */
  phoneClearance: "pb-[calc(88px+env(safe-area-inset-bottom))] lg:pb-5",
  /** Chips: h-9 desktop, h-10 phone. */
  chip: "inline-flex h-10 shrink-0 items-center gap-1.5 rounded-md border px-3.5 text-[14px] lg:h-9 lg:text-[13px]",
  chipSelected: "border-primary bg-primary/10 text-primary font-medium",
  chipIdle: "border-border bg-background text-foreground hover:bg-accent",
  focusRing: "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background",
  /** Every input ≥16px on phone (no zoom on focus). */
  input: "text-[16px] lg:text-sm",
} as const;

/** Pill/dot/text tones (H14 / R3): colour always paired with a word; amber and red are text or tint only. */
export const tones: Record<Tone, string> = {
  neutral: "bg-sunken text-muted-foreground",
  primary: "bg-primary-tint text-primary",
  danger: "bg-late-tint text-late",
  warning: "bg-due-tint text-due",
  success: "bg-ok-tint text-ok",
  /** No fifth hue: info is neutral (spec §1.3). */
  info: "bg-sunken text-muted-foreground",
};

/** Text-only variants (KPI values, relative dates). */
export const toneText: Record<Tone, string> = {
  neutral: "text-foreground",
  primary: "text-primary",
  danger: "text-late",
  warning: "text-due",
  success: "text-ok",
  info: "text-foreground",
};

/** Solid dots (6–8px). */
export const toneDot: Record<Tone, string> = {
  neutral: "bg-ink-3",
  primary: "bg-primary",
  danger: "bg-late",
  warning: "bg-due",
  success: "bg-ok",
  info: "bg-ink-3",
};

/** Admin density tokens (spec §1.2, §1.4). */
export const kit = {
  /** Fluid table screens: no max width. */
  pageFluid: "w-full px-4 py-3 lg:px-5 lg:py-4 space-y-6",
  /** Form and reading pages. */
  pageReading: "mx-auto w-full max-w-[1120px] px-4 py-3 lg:px-5 lg:py-4 space-y-6",
  surface: "kit-sheet border bg-card",
  h1: "text-[20px] leading-[26px] lg:text-[22px] lg:leading-7 font-semibold",
  context: "text-[13px] leading-[18px] text-muted-foreground",
  sectionTitle: "text-base leading-[22px] font-semibold",
  th: "h-9 px-3 text-[12px] font-semibold text-muted-foreground",
  td: "px-3 text-[13px]",
  figureValue: "text-[18px] xl:text-[20px] leading-[26px] font-semibold num",
  figureLabel: "text-[12px] leading-4 text-muted-foreground",
  meta: "text-[12px] leading-4 text-ink-3",
  /** The dashed primary border reserved for ✦ suggestion chips (spec §1.5). */
  askChip: "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-dashed border-primary/60 px-2.5 text-[13px] text-foreground hover:bg-primary-tint",
} as const;
