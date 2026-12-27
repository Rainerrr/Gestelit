"use client";

import { Suspense, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, MoreHorizontal } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { PortalGate, usePortal } from "@/contexts/PortalContext";
import { NotificationProvider } from "@/contexts/NotificationContext";
import { NotificationCenter } from "@/components/notifications/notification-center";
import { canAccessHrRole } from "@/lib/auth/hr-access";
import { landingForRole, roleLabels, type PortalRole } from "@/lib/auth/portal-policy";
import { activeNavKey, navGroupsForRole, navHref, navItem, navItemsForRole, phoneTabsForRole, titleForPath } from "@/lib/nav/app-nav";
import { cn } from "@/lib/utils";
import { badgeCount, freshness } from "@/lib/format/display";
import { tokens } from "@/components/kit/tokens";
import { useIsDesktop, useOnline } from "@/components/kit/use-breakpoint";
import { ToastProvider } from "@/components/kit/feedback/toast";
import { usePageMeta } from "@/components/kit/page/page-meta";
import { setFallbackDocumentTitle } from "@/components/kit/page/page-header";
import { PORTAL_ACCOUNT_LINKS, SystemThemeSync } from "@/components/kit/shell/account-menu";
import { SideNav, type SideNavGroup } from "@/components/kit/shell/side-nav";
import { TopBar } from "@/components/kit/shell/top-bar";
import { PhoneHeader } from "@/components/kit/shell/phone-header";
import { BottomTabs, type BottomTab } from "@/components/kit/shell/bottom-tabs";
import { MoreSheet } from "@/components/kit/shell/more-sheet";
import { GlobalSearch } from "@/components/kit/shell/global-search";
import { FreshnessChip, useBinaFreshness } from "@/components/kit/shell/freshness-chip";
import { useNavBadges, type NavBadges } from "@/components/kit/shell/use-nav-badges";
import { SalesChrome, SalesExtras } from "@/components/kit/shell/sales/sales-chrome";
import { AssistantDock, AssistantDockLauncher, AssistantDockProvider, useAssistantDock, useAssistantSuggestion } from "@/components/ai/assistant-dock";
import { registerPurchasingBadges } from "@/app/purchasing/_components/nav-badges";
// Package badge sources, registered from the shell so they show from the first page (§2.2): רכש / ספקים (P3) and
// מכירות › לקוחות (P8, registers on import). Both are GETs; a role without access gets null and no badge.
import "@/components/sales/customers/unassigned-badge";

registerPurchasingBadges();

/**
 * The one portal shell (admin spec §1.7, §5.1). Role-aware: SideNav + TopBar (≥1024) or PhoneHeader + BottomTabs.
 * It hosts PortalGate, ToastProvider, NotificationProvider (fixes the /purchasing crash), the ✦ AssistantDock,
 * and on /sales/* the sales chrome with its overlays (admin there sees the portal's grouped sidebar).
 * Mounted by app/admin, app/purchasing, app/account, app/alerts and app/sales layouts. Pages render no chrome.
 *
 * Nothing here POSTs on view (R14): notifications stream + GETs only, nav badges are GETs once a minute.
 * Print pages (posters) render bare.
 */

const BARE_PATHS = ["/admin/hr/complaints/poster", "/admin/stations/posters"];
const isBare = (pathname: string) => BARE_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));

const wideQuery = "(min-width: 1280px)";
const subscribeWide = (listener: () => void) => {
  const media = window.matchMedia(wideQuery);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
};
function useIsWide() {
  return useSyncExternalStore(subscribeWide, () => window.matchMedia(wideQuery).matches, () => true);
}

const RAIL_KEY = "gestelit:nav:rail";
const RAIL_EVENT = "gestelit:nav:rail";
const readRail = () => {
  try {
    return window.localStorage.getItem(RAIL_KEY) === "1";
  } catch {
    return false;
  }
};
const subscribeRail = (listener: () => void) => {
  window.addEventListener(RAIL_EVENT, listener);
  return () => window.removeEventListener(RAIL_EVENT, listener);
};

function OfflineBar() {
  const online = useOnline();
  if (online) return null;
  return (
    <div role="status" className="border-b bg-sunken px-4 py-2 text-center text-[13px] text-foreground">
      אין חיבור. נסו שוב כשהחיבור יחזור.
    </div>
  );
}

/** Sidebar groups for the role with live badge numbers. */
function useNavGroups(role: PortalRole | null | undefined, hr: boolean, badges: NavBadges): SideNavGroup[] {
  return useMemo(() => navGroupsForRole(role, { hr }).map((group, _index, all) => ({
    group: group.group,
    // A single group (purchasing: 5 items) is flat, without a header.
    label: all.length === 1 ? "" : group.label,
    items: group.items.map((item) => {
      const value = item.badge ? badges[item.badge] : undefined;
      // דיווחי רצפה: red only while a malfunction is open.
      // סנכרון BINA: amber at 2–6h, red from 6h (the same as the top-bar chip and the sync page).
      const tone = item.key === "reports" ? (badges.malfunctionOpen ? "late" : "neutral") : item.key === "sync" ? (badges.syncSevere ? "late" : "due") : item.badgeTone;
      return { key: item.key, label: item.label, href: navHref(item), icon: item.icon, badge: typeof value === "number" && value > 0 ? value : undefined, badgeTone: tone };
    }),
  })), [role, hr, badges]);
}

/**
 * The bell for portal roles without stored notifications (purchasing): the same anatomy as the admin bell, a
 * popover with the open alert lines and "כל ההתראות ›" (never a bare link that skips the popover). Today the one
 * computed line is "BINA לא עודכן" (amber 2–6h, red 6h+); it clears itself when BINA syncs, so there is nothing to
 * mark as read.
 */
function PortalBell({ active, openAlerts, tone, freshnessText }: { active: boolean; openAlerts: number; tone: "late" | "due" | "ok" | "neutral"; freshnessText: string | null }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={openAlerts ? `התראות, ${openAlerts} פתוחות` : "התראות"} aria-current={active ? "page" : undefined} className={cn("relative flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-sunken hover:text-foreground", active && "bg-primary-tint text-primary", tokens.focusRing)}>
          <Bell className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden />
          {openAlerts ? (
            <span aria-hidden className={cn("absolute end-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold leading-none text-background", tone === "late" ? "bg-late" : "bg-due")}>
              <bdi dir="ltr">{badgeCount(openAlerts)}</bdi>
            </span>
          ) : null}
        </button>
      </PopoverTrigger>
      <PopoverContent dir="rtl" align="end" collisionPadding={12} className="w-80 p-0">
        <div className="flex items-center justify-between border-b px-3 py-2">
          <p className="text-[14px] font-semibold">התראות</p>
          <Link href="/alerts" onClick={() => setOpen(false)} className={cn("text-[13px] text-primary hover:underline", tokens.focusRing)}>כל ההתראות ›</Link>
        </div>
        {openAlerts ? (
          <Link href="/alerts" onClick={() => setOpen(false)} className={cn("block px-3 py-2.5 text-[13px] hover:bg-sunken", tokens.focusRing)}>
            <span className={cn("font-medium", tone === "late" ? "text-late" : "text-due")}>BINA לא עודכן</span>
            {freshnessText ? <span className="block text-[12px] text-muted-foreground">{freshnessText}</span> : null}
          </Link>
        ) : (
          <p className="px-3 py-3 text-[13px] text-muted-foreground">אין התראות פתוחות.</p>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** The last nav item the user was on (module-level: survives the shell remounting between portal sections). */
let lastScreenKey: ReturnType<typeof activeNavKey> = null;

function PortalChrome({ children, role, groups, badges }: { children: ReactNode; role: PortalRole | null; groups: SideNavGroup[]; badges: NavBadges }) {
  const pathname = usePathname() || "/admin";
  const { user } = usePortal();
  const isDesktop = useIsDesktop();
  const wide = useIsWide();
  const dock = useAssistantDock();
  const suggestion = useAssistantSuggestion();
  const meta = usePageMeta();
  const pinnedRail = useSyncExternalStore(subscribeRail, readRail, () => false);
  const [moreOpen, setMoreOpen] = useState(false);
  // Only roles that may read the sync status ask for it (no 403 on every page view for other roles).
  const latest = useBinaFreshness(role === "admin" || role === "purchasing");
  const ownKey = activeNavKey(pathname);
  useEffect(() => {
    if (ownKey) lastScreenKey = ownKey;
  }, [ownKey]);
  // "⤢ פתיחה כטבלה" keeps the screen the table came from lit (the table page is not a nav item of its own).
  const activeKey = ownKey ?? (pathname.startsWith("/admin/ask/table") ? lastScreenKey : null);
  const routeTitle = titleForPath(pathname);
  const ownMeta = meta && meta.path === pathname ? meta : null;
  const syncHref = role === "admin" ? navHref(navItem("sync")) : null;

  useEffect(() => {
    setFallbackDocumentTitle(routeTitle ? `${routeTitle} · Gestelit` : "Gestelit");
    return () => setFallbackDocumentTitle(null);
  }, [routeTitle]);

  // The drawer and the content offset read the dock width (desktop only).
  const docked = Boolean(isDesktop && dock.isOpen);
  useEffect(() => {
    if (!docked) return;
    document.documentElement.style.setProperty("--dock-width", `${dock.width}px`);
    return () => {
      document.documentElement.style.removeProperty("--dock-width");
    };
  }, [docked, dock.width]);

  const toggleRail = () => {
    try {
      window.localStorage.setItem(RAIL_KEY, pinnedRail ? "0" : "1");
    } catch {
      // Storage blocked: the rail cannot be pinned.
    }
    window.dispatchEvent(new Event(RAIL_EVENT));
  };

  const userLine = user ? { name: user.full_name, roleLine: roleLabels[user.portal_role] } : null;
  // /alerts and /account* have no sidebar item: their home is the bell and the footer account row.
  const onAlerts = pathname === "/alerts" || pathname.startsWith("/alerts/");
  const onAccount = pathname === "/account" || pathname.startsWith("/account/");
  // Non-admin portal roles (purchasing): the bell links to /alerts and carries the same open count that /alerts
  // lists for them (today: the computed "BINA לא עודכן" line, amber 2–6h, red 6h+).
  const syncTone = latest === undefined ? "neutral" : freshness(latest).tone;
  const openAlerts = syncTone === "neutral" ? 0 : 1;
  const bell = role === "admin" ? <NotificationCenter active={onAlerts} /> : (
    <PortalBell active={onAlerts} openAlerts={openAlerts} tone={syncTone} freshnessText={latest === undefined ? null : freshness(latest).text} />
  );

  if (isDesktop === null) return <main className="min-h-dvh bg-background">{children}</main>;

  if (isDesktop) {
    // The sidebar auto-rails while the dock is open below 1280 (or when pinned).
    const rail = pinnedRail || (dock.isOpen && !wide);
    return (
      <div className="flex min-h-dvh bg-background" data-assistant-open={dock.isOpen || undefined}>
        <SideNav
          groups={groups}
          activeKey={activeKey}
          user={userLine}
          homeHref={role ? landingForRole(role) : "/"}
          accountLinks={PORTAL_ACCOUNT_LINKS}
          rail={rail}
          onToggleRail={toggleRail}
          accountActive={onAccount}
        />
        <div data-shell-content className="flex min-w-0 flex-1 flex-col" style={{ paddingLeft: "var(--drawer-push, 0px)" }}>
          <TopBar
            search={<GlobalSearch variant="field" />}
            freshness={<FreshnessChip latest={latest} href={syncHref} />}
            onAsk={dock.available ? dock.toggle : undefined}
            askOpen={dock.isOpen}
            bell={bell}
          />
          <OfflineBar />
          {/* Clips horizontal spill (a wide table, a sticky header) so nothing paints over the dock or scrolls the page.
              The bottom padding lets the last rows and table pagination scroll clear of the floating ✦ button. */}
          <main id="portal-main" className={cn("min-w-0 flex-1 overflow-x-clip", dock.available && "pb-20")}>{children}</main>
        </div>
        <AssistantDock variant="docked" />
        {pathname !== "/admin" && pathname !== "/sales/ai" ? <AssistantDockLauncher /> : null}
      </div>
    );
  }

  const tabs: BottomTab[] = [];
  const roleTabs = phoneTabsForRole(role);
  for (const item of roleTabs.slice(0, 2)) {
    tabs.push({ key: item.key, label: item.label, href: navHref(item), icon: item.icon, badge: item.badge ? badges[item.badge] : undefined, badgeTone: item.badgeTone });
  }
  // The centre ✦ is the phone's floating entry; a page suggestion shows as one dot on it.
  if (dock.available) tabs.push({ key: "ask", label: "שאלו", centre: pathname !== "/admin", glyph: "✦", onSelect: () => dock.open({ tab: "chat" }), badge: suggestion && pathname !== "/admin" ? 1 : undefined });
  tabs.push({ key: "alerts", label: "התראות", href: "/alerts", icon: Bell });
  tabs.push({ key: "more", label: "עוד", icon: MoreHorizontal, onSelect: () => setMoreOpen(true) });

  return (
    <div className="min-h-dvh bg-background">
      <PhoneHeader workspace={pathname.startsWith("/sales") ? "מכירות" : role === "purchasing" ? "רכש" : "ניהול"} title={ownMeta?.title || routeTitle} back={ownMeta?.back ?? null} userName={user?.full_name ?? ""} accountLinks={PORTAL_ACCOUNT_LINKS} />
      <OfflineBar />
      <main id="portal-main" className="min-w-0 overflow-x-clip pb-[calc(72px+env(safe-area-inset-bottom))]">{children}</main>
      <BottomTabs tabs={tabs} activeKey={pathname === "/alerts" ? "alerts" : activeKey} ariaLabel="ניווט ראשי" />
      <MoreSheet open={moreOpen} onOpenChange={setMoreOpen} groups={groups} activeKey={activeKey} accountLinks={PORTAL_ACCOUNT_LINKS} />
      <AssistantDock variant="sheet" />
    </div>
  );
}

function ShellRouter({ children }: { children: ReactNode }) {
  const pathname = usePathname() || "/";
  const { user } = usePortal();
  const role = user?.portal_role ?? null;
  const hr = canAccessHrRole(role);
  const onSales = pathname === "/sales" || pathname.startsWith("/sales/");
  // Only the badge sources of nav items this role sees are loaded (no 403s on view for other roles).
  const badgeSources = useMemo(
    () => navItemsForRole(role, { hr }).flatMap((item) => (item.badge ? [item.badge] : [])),
    [role, hr],
  );
  const badges = useNavBadges(role, { hr, enabled: role === "admin" || role === "purchasing", defer: onSales, sources: badgeSources });
  const groups = useNavGroups(role, hr, badges);

  // Sales roles keep the sales chrome. Admin viewing /sales/* stays in the portal shell (admin spec §2.2): the same
  // grouped sidebar, top bar (search · freshness · ✦ שאלו · bell), role line and dock; the sales overlays still mount.
  // A sales role keeps it on /alerts and /account too (its nav, its bell, its role line "מנהל/ת מכירות"), never the
  // admin shell with an empty sidebar and the admin-only BINA freshness GETs that answer 403 for this role.
  if (role === "sales" || (onSales && role !== "admin")) {
    return (
      <NotificationProvider enabled={false} sideEffects={false}>
        <SalesChrome portalNav={null}>{children}</SalesChrome>
        <SalesExtras pathname={pathname} />
      </NotificationProvider>
    );
  }

  return (
    <NotificationProvider enabled={role === "admin"} sideEffects={false}>
      {isBare(pathname) ? children : (
        <AssistantDockProvider enabled={role === "admin" || role === "purchasing"}>
          <PortalChrome role={role} groups={groups} badges={badges}>{children}</PortalChrome>
          {onSales ? <SalesExtras pathname={pathname} /> : null}
        </AssistantDockProvider>
      )}
    </NotificationProvider>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() || "/";
  if (pathname === "/sales/login") return <>{children}</>;
  return (
    <PortalGate>
      <ToastProvider>
        <div dir="rtl">
          <SystemThemeSync />
          <Suspense fallback={<main className="min-h-dvh bg-background">{children}</main>}>
            <ShellRouter>{children}</ShellRouter>
          </Suspense>
        </div>
      </ToastProvider>
    </PortalGate>
  );
}
