"use client";

import { useEffect, type RefObject } from "react";

const FOCUSABLE = 'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Keeps Tab / Shift+Tab inside the open ✦ panel (keyboard users cycle through it; a mouse can still use the page
 * beside the desktop panel). On open, focus moves to `initial` (the composer) or the panel; on close it returns to
 * the element that had it (the launcher, the top-bar button, a chip).
 */
export function useFocusTrap(container: RefObject<HTMLElement | null>, active: boolean, options: { focusComposer?: boolean } = {}) {
  const focusComposer = options.focusComposer ?? true;
  useEffect(() => {
    if (!active) return;
    const node = container.current;
    if (!node) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const frame = requestAnimationFrame(() => {
      if (node.contains(document.activeElement)) return;
      const composer = focusComposer ? node.querySelector<HTMLElement>("[data-autofocus]") : null;
      (composer ?? node).focus({ preventScroll: true });
    });
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const items = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((element) => element.offsetParent !== null || element === document.activeElement);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      const current = document.activeElement;
      if (event.shiftKey && (current === first || !node.contains(current))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (current === last || !node.contains(current))) {
        event.preventDefault();
        first.focus();
      }
    };
    node.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(frame);
      node.removeEventListener("keydown", onKey);
      // Back to where the user was, or to the launcher when that element is gone.
      const target = previous && document.contains(previous) && previous !== document.body ? previous : document.querySelector<HTMLElement>("[data-assistant-launcher]");
      target?.focus({ preventScroll: true });
    };
  }, [active, container, focusComposer]);
}
