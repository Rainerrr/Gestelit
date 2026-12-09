"use client";

import { useRouter } from "next/navigation";
import { navHref, navItem, type NavKey } from "@/lib/nav/app-nav";
import type { PageTabsProps } from "@/components/kit/page/page-tabs";
import { useIsDesktop } from "@/components/kit/use-breakpoint";

/**
 * The purchasing sub-route tabs (spec §5.12, §6.3): רכש · נייר · תיקי יבוא · ספקים · חשבוניות פתוחות. They mirror the
 * purchasing nav (labels come from lib/nav/app-nav.ts, R12) and are the phone's way between the five screens.
 * חשבוניות פתוחות belongs to P4: it follows the nav's interim link until that route lands.
 *
 * Phone and tablet only: on desktop the sidebar already lists the same five links, and a 40px tab row would push the
 * first ledger row past the 1093×700 budget (R11). Returns undefined on desktop (and before hydration).
 */
const KEYS: NavKey[] = ["purchasing", "paper", "imports", "suppliers", "finance"];
const OWN: ReadonlySet<NavKey> = new Set(["purchasing", "paper", "imports", "suppliers"]);

export const purchasingHref = (key: NavKey) => (OWN.has(key) ? navItem(key).href : navHref(navItem(key)));

export function usePurchasingTabs(active: NavKey): PageTabsProps | undefined {
  const router = useRouter();
  const isDesktop = useIsDesktop();
  if (isDesktop !== false) return undefined;
  return {
    ariaLabel: "רכש",
    tabs: KEYS.map((key) => ({ id: key, label: navItem(key).label, href: purchasingHref(key) })),
    value: active,
    onChange: (id) => router.push(purchasingHref(id as NavKey)),
  };
}
