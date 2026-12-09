"use client";

import { useSyncExternalStore } from "react";

/**
 * Page title + back link registered by PageHeader and read by PhoneHeader (spec §3.3, H9).
 * A tiny external store instead of context so registering never re-renders the whole shell.
 */

export type PageMeta = { title: string; back?: { href: string; label: string } | null; path: string } | null;

let current: PageMeta = null;
const listeners = new Set<() => void>();

export function setPageMeta(meta: PageMeta) {
  if (current?.title === meta?.title && current?.back?.href === meta?.back?.href && current?.path === meta?.path) return;
  current = meta;
  listeners.forEach((listener) => listener());
}

/** Clears only if the registered meta still belongs to the caller. */
export function clearPageMeta(path: string, title: string) {
  if (current?.path === path && current.title === title) setPageMeta(null);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function usePageMeta(): PageMeta {
  return useSyncExternalStore(subscribe, () => current, () => null);
}
