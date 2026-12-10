"use client";

import { useSyncExternalStore } from "react";

/**
 * Viewport hooks for the sales UI. Desktop chrome starts at 1024px (spec §2.1).
 * On the server (and the first client render) they return null, so callers render nothing viewport-specific.
 */

function mediaStore(query: string) {
  const subscribe = (listener: () => void) => {
    const media = window.matchMedia(query);
    media.addEventListener("change", listener);
    return () => media.removeEventListener("change", listener);
  };
  const get = () => window.matchMedia(query).matches;
  return { subscribe, get };
}

const desktop = mediaStore("(min-width: 1024px)");
const md = mediaStore("(min-width: 768px)");
const serverValue = () => null;

/** true ≥1024px, false below, null before hydration. */
export function useIsDesktop(): boolean | null {
  return useSyncExternalStore(desktop.subscribe, desktop.get, serverValue);
}

/** true ≥768px (table vs list in DataTable), null before hydration. */
export function useIsMdUp(): boolean | null {
  return useSyncExternalStore(md.subscribe, md.get, serverValue);
}

const online = {
  subscribe: (listener: () => void) => {
    window.addEventListener("online", listener);
    window.addEventListener("offline", listener);
    return () => {
      window.removeEventListener("online", listener);
      window.removeEventListener("offline", listener);
    };
  },
  get: () => navigator.onLine,
};

/** Browser connectivity (true on the server). */
export function useOnline(): boolean {
  return useSyncExternalStore(online.subscribe, online.get, () => true);
}

const lg = mediaStore("(min-width: 1024px)");
const xl = mediaStore("(min-width: 1280px)");

/** The Tailwind tier of the viewport ("md" below 1024, "lg", "xl" from 1280), null before hydration. */
export function useViewportTier(): "md" | "lg" | "xl" | null {
  const isLg = useSyncExternalStore(lg.subscribe, lg.get, serverValue);
  const isXl = useSyncExternalStore(xl.subscribe, xl.get, serverValue);
  if (isLg === null || isXl === null) return null;
  return isXl ? "xl" : isLg ? "lg" : "md";
}
