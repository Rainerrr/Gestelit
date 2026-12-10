"use client";

import type { ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { kit, tokens } from "@/components/kit/tokens";

/**
 * SelectionBar (admin spec §3.2): "נבחרו 3 · ⤓ ייצוא של הנבחרים · ✦ שאלו על 3 שנבחרו · [bulk action]".
 * Shown by DataTable while rows are selected; usable on its own.
 */
export function SelectionBar({ count, onClear, onExport, onAsk, actions, className }: {
  count: number;
  onClear: () => void;
  onExport?: () => void;
  onAsk?: () => void;
  actions?: ReactNode;
  className?: string;
}) {
  if (count <= 0) return null;
  return (
    <div role="region" aria-label="שורות שנבחרו" className={cn("flex min-h-11 flex-wrap items-center gap-2 rounded-lg border bg-primary-tint px-3 py-1.5 text-[13px]", className)}>
      <span className="font-medium">נבחרו <bdi dir="ltr" className="num">{count}</bdi></span>
      {onExport ? (
        <button type="button" onClick={onExport} className={cn("inline-flex h-8 items-center rounded-md px-2 hover:bg-card", tokens.focusRing)}>⤓ ייצוא של הנבחרים</button>
      ) : null}
      {onAsk ? (
        <button type="button" onClick={onAsk} className={cn(kit.askChip, tokens.focusRing)}>
          <span aria-hidden className="text-primary">✦</span> שאלו על {count} שנבחרו
        </button>
      ) : null}
      {actions}
      <button type="button" onClick={onClear} aria-label="ביטול הבחירה" className={cn("ms-auto inline-flex h-8 w-8 items-center justify-center rounded-md hover:bg-card", tokens.focusRing)}>
        <X className="h-4 w-4" aria-hidden />
      </button>
    </div>
  );
}
