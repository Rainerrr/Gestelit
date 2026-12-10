import { cn } from "@/lib/utils";

const tones = {
  late: "bg-red-500",
  today: "bg-amber-500",
  ok: "bg-emerald-500",
  neutral: "bg-slate-400",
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

/** Neutral primary action: purple is reserved for the logo. */
export const PRIMARY_ACTION = "bg-foreground text-background shadow-sm can-hover:hover:bg-foreground/85";
