"use client";

import { useSyncExternalStore } from "react";

const QUERY = "(prefers-reduced-motion: reduce)";
const subscribe = (listener: () => void) => {
  if (typeof window === "undefined" || !window.matchMedia) return () => undefined;
  const media = window.matchMedia(QUERY);
  media.addEventListener?.("change", listener);
  return () => media.removeEventListener?.("change", listener);
};
const read = () => (typeof window !== "undefined" && typeof window.matchMedia === "function" ? Boolean(window.matchMedia(QUERY)?.matches) : false);

/** True when the viewer asked for less motion: charts draw at once, text appears without the fade. */
export function useReducedMotion() {
  return useSyncExternalStore(subscribe, read, () => false);
}
