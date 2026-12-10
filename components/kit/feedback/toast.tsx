"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Tone } from "@/lib/sales/labels";
import { toneDot } from "@/components/kit/tokens";

/**
 * Sales toast (spec §3.3): one at a time, aria-live polite. Bottom-start on desktop (right of the content,
 * clear of the sidebar), above the bottom tabs on phone.
 */

export type ToastAction = { label: string; onClick: () => void };
export type ToastInput = { text: ReactNode; actions?: ToastAction[]; duration?: number; tone?: Tone };

type ToastState = ToastInput & { id: number };

type ToastContextValue = { toast: (input: ToastInput) => void; dismiss: () => void };

const ToastContext = createContext<ToastContextValue>({ toast: () => undefined, dismiss: () => undefined });

export function ToastProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<ToastState | null>(null);
  const idRef = useRef(0);

  const dismiss = useCallback(() => setCurrent(null), []);
  const toast = useCallback((input: ToastInput) => {
    idRef.current += 1;
    setCurrent({ ...input, id: idRef.current });
  }, []);

  useEffect(() => {
    if (!current) return;
    const timer = setTimeout(() => setCurrent((value) => (value?.id === current.id ? null : value)), current.duration ?? 6000);
    return () => clearTimeout(timer);
  }, [current]);

  const value = useMemo(() => ({ toast, dismiss }), [toast, dismiss]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        role="status"
        className="pointer-events-none fixed inset-x-4 bottom-[calc(88px+env(safe-area-inset-bottom))] z-[70] flex justify-center lg:inset-x-auto lg:bottom-6 lg:start-[236px] lg:justify-start"
      >
        {current ? (
          <div key={current.id} dir="rtl" className="pointer-events-auto flex min-h-12 w-full max-w-[440px] items-center gap-3 rounded-lg border bg-popover px-4 py-2.5 text-[14px] text-popover-foreground shadow-float animate-in fade-in-0 slide-in-from-bottom-2">
            {current.tone && current.tone !== "neutral" ? <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", toneDot[current.tone])} /> : null}
            <span className="min-w-0 flex-1">{current.text}</span>
            {current.actions?.map((action) => (
              <button
                key={action.label}
                type="button"
                className="min-h-11 shrink-0 rounded px-2 font-medium text-primary hover:bg-accent"
                onClick={() => {
                  setCurrent(null);
                  action.onClick();
                }}
              >
                {action.label}
              </button>
            ))}
            <button type="button" aria-label="סגירה" className="-me-2 flex min-h-11 min-w-11 items-center justify-center rounded text-muted-foreground hover:bg-accent" onClick={dismiss}>
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : null}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
