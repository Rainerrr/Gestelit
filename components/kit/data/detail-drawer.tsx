"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { tokens } from "@/components/kit/tokens";

/**
 * DetailDrawer (admin spec §3.3): 480px from the LEFT (end) edge. It pushes the content at ≥1280 and overlays below.
 * Esc and an outside click close it. The caller keeps it URL-backed (`?job=`, `?doc=`): open = the param is set,
 * onClose removes it. Anatomy, top to bottom:
 *  1. `headline` (identity + 2–3 decision numbers, 20/600)  2. `warning` (one line)
 *  3. `facts` (2-column definition list; empty values are not rendered)  4. `children` (related rows, compact table)
 *  5. `actions` at the bottom (1 primary, the rest outline, "✦ שאלו על זה" last).
 */

export type DrawerFact = { label: string; value: ReactNode };

const wideQuery = "(min-width: 1280px)";
const subscribeWide = (listener: () => void) => {
  const media = window.matchMedia(wideQuery);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
};

/** The page width the shell gives its content (sidebar and dock excluded), before any drawer push. */
const shellContentWidth = () => {
  const node = document.querySelector<HTMLElement>("[data-shell-content]");
  if (!node) return window.innerWidth;
  const push = Number.parseFloat(getComputedStyle(node).paddingLeft) || 0;
  return node.getBoundingClientRect().width - push;
};

export function DetailDrawer({ open, onClose, title, headline, warning, facts, children, actions, minContentWidth = 0, className }: {
  open: boolean;
  onClose: () => void;
  /** Accessible title (identity). */
  title: string;
  headline?: ReactNode;
  warning?: ReactNode;
  facts?: DrawerFact[];
  children?: ReactNode;
  actions?: ReactNode;
  /**
   * Push only when the page keeps at least this many px beside the drawer (≥1280 is still required); otherwise the
   * drawer overlays. A wide ledger passes ~1000 so its amounts never leave the screen. Default 0 = always push ≥1280.
   */
  minContentWidth?: number;
  className?: string;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLElement>(null);
  const wideViewport = useSyncExternalStore(subscribeWide, () => window.matchMedia(wideQuery).matches, () => false);
  // Measured once per open (and on viewport class changes): does the page still fit beside a pushed drawer?
  const [fits, setFits] = useState(true);
  useEffect(() => {
    if (!open || !wideViewport || minContentWidth <= 0) return;
    const measure = () => setFits(shellContentWidth() - 480 >= minContentWidth);
    const frame = requestAnimationFrame(measure);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", measure);
    };
  }, [open, wideViewport, minContentWidth]);
  const wide = wideViewport && (minContentWidth <= 0 || fits);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // Outside click closes (push mode has no backdrop). Clicks on table rows or [data-drawer-keep] switch records instead.
  useEffect(() => {
    if (!open || !wide) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target || panelRef.current?.contains(target)) return;
      if (target.closest("tr, [data-drawer-keep], [role=dialog], [data-radix-popper-content-wrapper]")) return;
      onClose();
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open, wide, onClose]);

  // Push the content on wide screens (the shell main reads the CSS variable).
  useEffect(() => {
    if (!open || !wide) return;
    document.documentElement.style.setProperty("--drawer-push", "480px");
    return () => {
      document.documentElement.style.removeProperty("--drawer-push");
    };
  }, [open, wide]);

  if (!open) return null;
  const shownFacts = (facts ?? []).filter((fact) => fact.value !== null && fact.value !== undefined && fact.value !== "" && fact.value !== 0);

  return (
    <>
      {!wide ? <div aria-hidden className="fixed inset-0 z-40 bg-foreground/10" onClick={onClose} /> : null}
      <aside
        ref={panelRef}
        role="dialog"
        aria-modal={!wide || undefined}
        aria-labelledby={titleId}
        dir="rtl"
        style={{ left: wide ? "var(--dock-width, 0px)" : 0 }}
        className={cn("fixed inset-y-0 z-50 flex w-full max-w-[480px] flex-col border-s bg-card shadow-float", wide && "top-14 shadow-none", className)}
      >
        <header className="flex items-start justify-between gap-3 border-b px-5 py-4">
          <div className="min-w-0 space-y-1">
            <h2 id={titleId} className="truncate text-[15px] font-semibold">{title}</h2>
            {headline ? <div className="text-[20px] font-semibold leading-7 num">{headline}</div> : null}
            {warning ? <p className="text-[13px] text-late">{warning}</p> : null}
          </div>
          <button type="button" onClick={onClose} aria-label="סגירה" className={cn("-me-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-md hover:bg-sunken", tokens.focusRing)}>
            <X className="h-4 w-4" />
          </button>
        </header>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {shownFacts.length ? (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5">
              {shownFacts.map((fact) => (
                <div key={fact.label} className="min-w-0">
                  <dt className="text-[12px] text-muted-foreground">{fact.label}</dt>
                  <dd className="truncate text-[13px]">{fact.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {/* Related rows scroll sideways inside the drawer, never cut at its edge. */}
          {children ? <div className="min-w-0 overflow-x-auto">{children}</div> : null}
        </div>
        {actions ? <footer className="flex flex-wrap items-center gap-2 border-t px-5 py-3">{actions}</footer> : null}
      </aside>
    </>
  );
}
