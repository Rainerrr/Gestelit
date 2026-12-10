"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

/**
 * Motion for the chart kit: subtle and once. Every helper honours prefers-reduced-motion (then values appear at
 * their final state immediately). No springs, no bounce: one ease-out curve, 500–900 ms.
 */

const QUERY = "(prefers-reduced-motion: reduce)";

const subscribe = (onChange: () => void) => {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const media = window.matchMedia(QUERY);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
};

/** true when the viewer asked for reduced motion (and on the server, so SSR never animates). */
export function usePrefersReducedMotion() {
  return useSyncExternalStore(
    subscribe,
    () => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia(QUERY).matches : false),
    () => true,
  );
}

const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;

/**
 * Counts from the previously shown value (0 on first show) to `value` in `duration` ms. Returns the in-between
 * number; format it with display.ts. null stays null (the caller shows "—").
 */
export function useCountUp(value: number | null, duration = 700): number | null {
  const reduced = usePrefersReducedMotion();
  const [shown, setShown] = useState<number | null>(value === null ? null : reduced ? value : 0);
  const from = useRef<number>(0);
  const frame = useRef<number | null>(null);

  useEffect(() => {
    if (value === null) return;
    if (reduced) {
      frame.current = requestAnimationFrame(() => setShown(value));
      from.current = value;
      return () => {
        if (frame.current !== null) cancelAnimationFrame(frame.current);
      };
    }
    const start = performance.now();
    const origin = from.current;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const next = origin + (value - origin) * easeOutCubic(t);
      setShown(t >= 1 ? value : next);
      if (t < 1) frame.current = requestAnimationFrame(tick);
      else from.current = value;
    };
    frame.current = requestAnimationFrame(tick);
    return () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      from.current = value;
    };
  }, [value, duration, reduced]);

  return value === null ? null : shown;
}

/**
 * true for the first `ms` after mount (the chart's draw-in window), then false, so later data changes (period
 * switch) update in place instead of replaying the entrance. Always false under reduced motion.
 */
export function useEntrance(ms = 1200) {
  const reduced = usePrefersReducedMotion();
  const [active, setActive] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setActive(false), ms);
    return () => clearTimeout(timer);
  }, [ms]);
  return active && !reduced;
}

/** The width of an element (ResizeObserver), for SVG marks that must not stretch their strokes. */
export function useElementWidth<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const next = Math.round(entries[0]?.contentRect.width ?? 0);
      setWidth((prev) => (prev === next ? prev : next));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}
