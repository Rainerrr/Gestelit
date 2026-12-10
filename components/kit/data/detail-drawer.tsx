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
/** The least page width kept beside a pushed drawer; below it the drawer overlays. */
const MIN_PUSHED_CONTENT = 560;
const subscribeWide = (listener: () => void) => {
  const media = window.matchMedia(wideQuery);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
};

/**
 * The page width the shell gives its content (sidebar and dock excluded), before any drawer push. The shell content is
 * a flex-1 column and the push is its padding-left, so its border-box width is the same pushed or not: never subtract
 * the push here (that made pushed → too narrow → overlay → wide enough → pushed, a loop on every frame at 1280–1700).
 */
const shellContentWidth = () => {
  const node = document.querySelector<HTMLElement>("[data-shell-content]");
  if (!node) return window.innerWidth;
  return node.getBoundingClientRect().width;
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
  // Does the page still fit beside a pushed drawer? Re-measured when the shell content resizes (the ✦ dock opening
  // or closing, the window): with the dock and the drawer both open at 1440 the page would be squeezed to ~300px, so
  // the drawer overlays instead (beside the dock, see below).
  const [fits, setFits] = useState(true);
  const needed = Math.max(minContentWidth, MIN_PUSHED_CONTENT);
  useEffect(() => {
    if (!open || !wideViewport) return;
    const measure = () => setFits(shellContentWidth() - 480 >= needed);
    const frame = requestAnimationFrame(measure);
    const node = document.querySelector<HTMLElement>("[data-shell-content]");
    const observer = node && typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    // border-box: the push (padding) does not change it, so pushing never re-triggers the measurement.
    if (node) observer?.observe(node, { box: "border-box" });
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [open, wideViewport, needed]);
  const wide = wideViewport && fits;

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
      {/* Below 1280 the drawer overlays the page but never the ✦ dock: it and its backdrop start at the dock's edge, so
          "✦ שאלו על זה" from the drawer opens the dock beside it, both readable. */}
      {!wide ? <div aria-hidden className="fixed inset-y-0 right-0 z-40 !m-0 bg-foreground/10" style={{ left: "var(--dock-width, 0px)" }} onClick={onClose} /> : null}
      <aside
        ref={panelRef}
        role="dialog"
        aria-modal={!wide || undefined}
        aria-labelledby={titleId}
        dir="rtl"
        style={{ left: "var(--dock-width, 0px)" }}
        // Full height in both modes: when it pushes, the top bar moves with the content, so there is no band above it.
        // !m-0: a page that renders the drawer inside a space-y stack must not give it a margin (a band above it).
        className={cn("fixed bottom-0 top-0 z-50 !m-0 flex w-full max-w-[480px] flex-col border-s bg-card shadow-float", wide && "shadow-none", className)}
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
