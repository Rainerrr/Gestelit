"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/** The end-edge fade (RTL: the end is the left). Only applied while the row actually overflows. */
const FADE = "[mask-image:linear-gradient(to_left,#000_calc(100%_-_32px),transparent)]";

/** True while the element's content is wider than its box (re-measured on resize). */
function useOverflowing<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [overflowing, setOverflowing] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const measure = () => setOverflowing(node.scrollWidth > node.clientWidth + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    for (const child of Array.from(node.children)) observer.observe(child);
    return () => observer.disconnect();
  }, []);
  return [ref, overflowing] as const;
}

/**
 * A row of ✦ chips (and an optional nudge) that never cuts a chip mid-word. `mode="wrap"` (default): desktop wraps
 * onto a second line, the phone scrolls sideways. `mode="scroll"`: one line everywhere (a 56px header row) that
 * scrolls sideways. Either way a row that runs past its edge gets a fade at the end edge, so the cut chip reads as
 * "more" instead of a word chopped by overflow:hidden; a row that fits has no fade.
 */
export function ChipRow({ children, mode = "wrap", hideWhenCut, className }: {
  children: ReactNode;
  mode?: "wrap" | "scroll";
  /**
   * A one-line nudge whose text carries numbers ("6 באיחור · 93,428 ₪ ›"): when it does not fit, it is hidden rather
   * than cut, since a faded "3,428 ₪" would misread. The ✦ dock still offers the same chip.
   */
  hideWhenCut?: boolean;
  className?: string;
}) {
  const [ref, overflowing] = useOverflowing<HTMLDivElement>();
  return (
    <div
      ref={ref}
      className={cn(
        "flex min-h-9 min-w-0 items-center gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        mode === "wrap" ? "max-md:-mx-4 max-md:px-4 md:flex-wrap md:overflow-visible" : "whitespace-nowrap",
        overflowing && (hideWhenCut ? "invisible" : FADE),
        className,
      )}
    >
      {children}
    </div>
  );
}
