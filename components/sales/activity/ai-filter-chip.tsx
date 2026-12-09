"use client";

import { Sparkles, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { tokens } from "@/components/sales/ui/tokens";

/**
 * AI deep-link chip (spec §4.5, graft 12): "מסונן לפי שאלה: {customer} · {period}". Shown only with from_ai=1.
 * ✕ clears every filter from the link and returns to the role defaults. The question itself is in the title.
 */
export function AiFilterChip({ label, question, onDismiss, className }: {
  label: string;
  question?: string | null;
  onDismiss: () => void;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0", className)}>
      <span
        title={question || undefined}
        className="inline-flex min-h-10 min-w-0 max-w-full items-center gap-2 rounded-full border border-primary/40 bg-primary/10 pe-1 ps-3 text-[14px] text-primary lg:min-h-9 lg:text-[13px]"
      >
        <Sparkles className="h-4 w-4 shrink-0" aria-hidden />
        <span className="min-w-0 truncate">מסונן לפי שאלה: {label}</span>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="הסרת הסינון לפי השאלה"
          className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-primary/15 lg:h-8 lg:w-8", tokens.focusRing)}
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      </span>
    </div>
  );
}
