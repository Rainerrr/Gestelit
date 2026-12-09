"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Portal top bar (admin spec §5.1): 56px, sticky. Start: GlobalSearch (also the ask bar). End, right → left:
 * FreshnessChip · ✦ שאלו (ghost, labelled; Ctrl/⌘ J) · bell. The avatar lives in the sidebar footer.
 */
export function TopBar({ search, freshness, onAsk, askOpen, bell, className }: {
  search: ReactNode;
  freshness?: ReactNode;
  onAsk?: () => void;
  askOpen?: boolean;
  bell?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("sticky top-0 z-30 flex h-14 shrink-0 items-center gap-3 border-b bg-card px-5", className)}>
      <div className="min-w-0 flex-1">{search}</div>
      <div className="flex shrink-0 items-center gap-1">
        {freshness}
        {onAsk ? (
          <Button type="button" variant="ghost" className="h-9 gap-1.5 px-3 text-[14px]" aria-pressed={askOpen} aria-keyshortcuts="Control+J" onClick={onAsk}>
            <span aria-hidden className="text-primary">✦</span>
            שאלו
          </Button>
        ) : null}
        {bell}
      </div>
    </div>
  );
}
