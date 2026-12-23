"use client";

import { PressMark } from "@/components/kit/press-icons";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { tokens } from "@/components/kit/tokens";

/**
 * The floating ✦ שאלו button (owner feedback 10 Dec 2026: "no floating button to interact with"). Bottom corner on
 * the logical END side (left in RTL), above content, never over a drawer (it sits beside one: --drawer-push) and the
 * shells pad their main content so table pagination scrolls clear of it. Hidden while the panel is open.
 *
 * One proactive suggestion per page (computed from live counts, never an LLM call): a quiet dot with a single soft
 * pulse, and on hover / focus a small card with the suggestion and ✕ (dismissed for today). Tapping the card asks
 * the question; tapping the button opens the panel, where the suggestion leads the welcome.
 */
export function AssistantLauncher({ open, onOpen, suggestion, onSuggestion, onDismiss, shortcut = "Ctrl J", bottomOffset, className }: {
  open: boolean;
  onOpen: () => void;
  suggestion?: string | null;
  onSuggestion?: () => void;
  onDismiss?: () => void;
  shortcut?: string;
  /** Extra distance from the bottom (phone: above the tab bar). */
  bottomOffset?: string;
  className?: string;
}) {
  const [hover, setHover] = useState(false);
  // The dot pulses twice when a suggestion appears, then rests (calm, not a beacon).
  const [pulse, setPulse] = useState(false);
  useEffect(() => {
    if (!suggestion) return;
    const start = window.setTimeout(() => setPulse(true), 0);
    const stop = window.setTimeout(() => setPulse(false), 2600);
    return () => {
      window.clearTimeout(start);
      window.clearTimeout(stop);
    };
  }, [suggestion]);
  if (open) return null;
  const text = suggestion?.replace(/\s*›\s*$/, "") ?? null;
  return (
    <div
      data-assistant-launcher-root
      className={cn("fixed z-40 flex flex-col items-end gap-2 print:hidden", className)}
      style={{ left: "calc(var(--drawer-push, 0px) + 1.25rem)", bottom: bottomOffset ?? "1.25rem" }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setHover(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHover(false);
      }}
      dir="rtl"
    >
      {text && hover ? (
        <div role="note" className="flex w-72 max-w-[calc(100vw-2.5rem)] items-start gap-2 rounded-lg border bg-popover p-2.5 text-[13px] shadow-float animate-in fade-in-0 slide-in-from-bottom-1 duration-150 motion-reduce:animate-none">
          <button type="button" onClick={onSuggestion} className={cn("min-w-0 flex-1 rounded text-start leading-5 hover:text-primary", tokens.focusRing)}>
            <span className="block text-[11px] font-medium text-primary">✦ הצעה למסך הזה</span>
            {text}
          </button>
          {onDismiss ? (
            <button type="button" onClick={onDismiss} aria-label="הסתרת ההצעה להיום" className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-sunken", tokens.focusRing)}>
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          ) : null}
        </div>
      ) : null}
      <button
        type="button"
        data-assistant-launcher
        onClick={onOpen}
        aria-label={text ? `שאלו את הנתונים · הצעה: ${text}` : "שאלו את הנתונים"}
        aria-keyshortcuts="Control+J Meta+J"
        title={`שאלו את הנתונים (${shortcut})`}
        className={cn(
          "relative inline-flex h-12 items-center gap-2 rounded-2xl bg-foreground pe-4 ps-4 text-[15px] font-medium text-background shadow-float transition-[transform,box-shadow] duration-200 ease-out hover:-translate-y-0.5 active:translate-y-0 motion-reduce:transition-none motion-reduce:hover:translate-y-0 animate-in fade-in-0 zoom-in-95 duration-200",
          tokens.focusRing,
        )}
      >
        <PressMark aria-hidden className="h-[18px] w-[18px]" />
        <span>שאלו</span>
        {text ? (
          <span aria-hidden className="absolute -end-0.5 -top-0.5 flex h-3.5 w-3.5">
            {pulse ? <span className="absolute inline-flex h-full w-full rounded-full bg-primary/50 motion-safe:animate-ping" /> : null}
            <span className="relative inline-flex h-3.5 w-3.5 rounded-full border-2 border-background bg-due" data-suggestion-dot />
          </span>
        ) : null}
      </button>
    </div>
  );
}
