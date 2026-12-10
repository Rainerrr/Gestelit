import { cn } from "@/lib/utils";

/** Status colours are the shared late / due / ok tokens (admin spec §1.3); no fifth hue. */
const tones = {
  late: "bg-late",
  today: "bg-due",
  ok: "bg-ok",
  neutral: "bg-ink-3",
} as const;

/** Small (8px) status indicator; the label is for screen readers and the tooltip. */
export function StatusDot({ tone, label, className }: { tone: keyof typeof tones; label: string; className?: string }) {
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn("inline-block h-2 w-2 shrink-0 rounded-full", tones[tone], className)}
    />
  );
}

/**
 * Kept for old call sites: the primary action is now the default Button (filled primary-fill, admin spec R2/R3:
 * purple = the one primary action), so this adds nothing. Callers can drop it.
 */
export const PRIMARY_ACTION = "";
