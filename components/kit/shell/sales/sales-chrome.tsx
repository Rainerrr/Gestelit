"use client";

import { Suspense, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useSalesSession } from "@/lib/sales/use-sales-session";
import { askContextForPath, askHref, reportHref } from "@/lib/sales/overlay-links";
import { AssistantLauncher } from "@/components/ai/assistant-launcher";
import { dismissNudge, isNudgeDismissed } from "@/lib/ai/nudges";
import { useSalesResource } from "@/lib/sales/fetcher";
import { listDueFollowUps } from "@/lib/sales/data/followups";
import { listQuotes } from "@/lib/sales/data/quotes";
import { useSalesNotifications } from "@/components/sales/sales-notifications-bell";
import type { AccountLink } from "@/components/kit/shell/account-menu";
import { BottomTabs } from "@/components/kit/shell/bottom-tabs";
import { activeNavKey, bottomTabs, navItems, titleForPath } from "@/components/kit/shell/sales/sales-nav";
import { OverlayHost } from "@/components/sales/ui/overlay-host";
import { usePageMeta } from "@/components/kit/page/page-meta";
import { PhoneHeader } from "@/components/kit/shell/sales/sales-phone-header";
import { SideNav, type SideNavGroup } from "@/components/kit/shell/side-nav";
import { TopBar } from "@/components/kit/shell/sales/sales-top-bar";
import { useIsDesktop, useOnline } from "@/components/kit/use-breakpoint";

/** Admin viewing /sales/* sees the portal's grouped sidebar (admin spec §2.2): the shell is shared. */
export type PortalNavOverride = { groups: SideNavGroup[]; activeKey: string | null; homeHref: string; accountLinks: AccountLink[] };

/**
 * The sales chrome, mounted by the portal AppShell on /sales/* (sales spec §3.3, §4.0). Desktop ≥1024: right sidebar + top bar. Phone: sticky header + bottom tabs
 * (hidden while the report is open). Hosts the toast provider, the overlays (report / newClient / ask), the
 * old-hash redirects (§2.3) and the single bell. Pages render no chrome of their own.
 * The chrome is chosen in JS (not CSS) so the bell, search and nav exist once in the DOM per viewport.
 */

const customerRefFromPath = (pathname: string) => {
  const match = /^\/sales\/clients\/([^/]+)$/.exec(pathname);
  return match ? decodeURIComponent(match[1]) : null;
};

export function HashRedirects({ pathname }: { pathname: string }) {
  const router = useRouter();
  useEffect(() => {
    if (pathname !== "/sales") return;
    const apply = () => {
      const hash = window.location.hash;
      if (hash === "#new-report") router.replace(reportHref("/sales"));
      else if (hash === "#my-reports") router.replace("/sales/activity?scope=mine");
    };
    apply();
    window.addEventListener("hashchange", apply);
    return () => window.removeEventListener("hashchange", apply);
  }, [pathname, router]);
  return null;
}

/** A quote joins the Today queue after this many days without an answer (same rule as היום, spec §4.2). */
const QUOTE_QUEUE_DAYS = 2;

/**
 * The "היום" badge (spec §2.1) = overdue + due-today follow-ups + my quotes waiting ≥2 days, i.e. the same count
 * as "לטיפול עכשיו". Refetches with every sales:invalidate. Until it loads, the bell's reminder count stands in.
 */
function useTodayQueueCount(enabled: boolean, fallback: number) {
  const queue = useSalesResource(enabled ? "shell:today-queue-count" : null, async (signal) => {
    const [followUps, quotes] = await Promise.all([listDueFollowUps({ signal }), listQuotes({}, signal)]);
    const due = followUps.items.filter((item) => item.due === "late" || item.due === "today").length;
    const stale = quotes.stale.filter((quote) => quote.status === "sent" && (quote.is_stale || quote.days_waiting >= QUOTE_QUEUE_DAYS)).length;
    return due + stale;
  });
  return queue.data ?? fallback;
}

const wideQuery = "(min-width: 1280px)";
const subscribeWide = (listener: () => void) => {
  const media = window.matchMedia(wideQuery);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
};
/** ≥1280px: room for the sidebar, the page and the 440px ask sheet side by side. */
function useIsWide() {
  return useSyncExternalStore(subscribeWide, () => window.matchMedia(wideQuery).matches, () => true);
}

function OfflineBar() {
  const online = useOnline();
  if (online) return null;
  return (
    <div role="status" className="border-b bg-muted px-4 py-2 text-center text-[13px] text-foreground">
      אין חיבור. נסו שוב כשהחיבור יחזור.
    </div>
  );
}

export function SalesChrome({ children, portalNav }: { children: ReactNode; portalNav?: PortalNavOverride | null }) {
  const pathname = usePathname() || "/sales";
  const searchParams = useSearchParams();
  const router = useRouter();
  const session = useSalesSession();
  const isDesktop = useIsDesktop();
  const meta = usePageMeta();
  const { todayCount: reminderCount } = useSalesNotifications();
  const todayCount = useTodayQueueCount(Boolean(session.user), reminderCount);
  // The ✦ ask sheet (?ask=1) pushes the page (A2); below 1280 the sidebar rails so the page keeps its width.
  const wide = useIsWide();
  const askRail = searchParams?.get("ask") === "1" && !wide;

  const navUser = { isManager: session.isManager };
  const badges = todayCount ? { today: todayCount } : {};
  const activeKey = activeNavKey(pathname);
  const reportOpen = searchParams?.get("report") === "1" || pathname === "/sales/report";
  const customerRef = customerRefFromPath(pathname);
  const ownMeta = meta && meta.path === pathname ? meta : null;
  const title = ownMeta?.title || titleForPath(pathname);

  const currentPath = () => {
    const query = searchParams?.toString() ?? "";
    return query ? `${pathname}?${query}` : pathname;
  };
  // ⊕ knows its context: on a customer page it opens the report with that customer.
  const handleReport = () => router.push(reportHref(currentPath(), { client: customerRef }), { scroll: false });

  // The floating ✦ (owner feedback 10 Dec 2026): the ask sheet on desktop, a bottom sheet on the phone. One quiet
  // suggestion: the follow-ups due today (the same count as the היום badge), dismissable for the day.
  const askOpen = searchParams?.get("ask") === "1";
  const [, setDismissed] = useState(0);
  const followNudge = todayCount > 0 && session.user ? { id: "sales:due-today" } : null;
  const suggestion = followNudge && !isNudgeDismissed(followNudge, session.user?.id ?? "anon")
    ? `${todayCount === 1 ? "לקוח אחד" : `${todayCount} לקוחות`} לחזור אליהם היום. למי קודם? ›`
    : null;
  const handleAsk = (q?: string) => router.push(askHref(q ?? null, currentPath(), { phone: false, ...askContextForPath(pathname) }), { scroll: false });
  const launcher = (!isDesktop && pathname === "/account/automations") || reportOpen || !session.canAskAi || pathname === "/sales/ai" ? null : (
    <AssistantLauncher
      open={askOpen}
      onOpen={() => handleAsk()}
      suggestion={suggestion}
      onSuggestion={() => handleAsk("למי אני צריך לחזור היום ומי באיחור? בקצרה, לפי דחיפות.")}
      onDismiss={() => {
        if (followNudge) dismissNudge(followNudge, session.user?.id ?? "anon");
        setDismissed((value) => value + 1);
      }}
      bottomOffset={isDesktop ? undefined : "calc(76px + env(safe-area-inset-bottom))"}
    />
  );

  if (isDesktop === null) return <main className="min-h-dvh bg-background">{children}</main>;

  if (isDesktop) {
    return (
      <div className="flex min-h-dvh bg-background">
        {portalNav ? (
          <SideNav
            groups={portalNav.groups}
            activeKey={portalNav.activeKey}
            homeHref={portalNav.homeHref}
            accountLinks={portalNav.accountLinks}
            user={session.user ? { name: session.user.full_name, roleLine: session.roleLine } : null}
          />
        ) : (
          <SideNav
            items={navItems(navUser, badges)}
            activeKey={activeKey}
            user={session.user ? { name: session.user.full_name, roleLine: session.roleLine } : null}
            onReport={handleReport}
            canReport={session.canWrite || session.loading}
            // The customer page's header "דווח" is that screen's one filled button.
            reportVariant={customerRef ? "outline" : "default"}
            rail={askRail}
            // /account and /account/memory have no nav item: the footer account row is their highlighted home.
            accountActive={pathname === "/account" || pathname.startsWith("/account/")}
          />
        )}
        {/* The open ✦ ask sheet (440px, left edge) pushes the content instead of covering it (A2); see AskSheet. */}
        <div className="flex min-w-0 flex-1 flex-col" style={{ paddingLeft: "var(--ask-push, 0px)" }}>
          <TopBar />
          <OfflineBar />
          <main id="sales-main" className="min-w-0 flex-1 pb-20">{children}</main>
        </div>
        {launcher}
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-background">
      <PhoneHeader title={title} back={ownMeta?.back ?? null} />
      <OfflineBar />
      {/* Clearance for the fixed bottom tabs, applied once here so old pages clear the bar too. */}
      <main id="sales-main" className={reportOpen ? "min-w-0" : pathname === "/sales/ai" ? "min-w-0 pb-[calc(80px+env(safe-area-inset-bottom))]" : "min-w-0 pb-[calc(136px+env(safe-area-inset-bottom))]"}>{children}</main>
      {launcher}
      {!reportOpen ? (
        <BottomTabs
          tabs={bottomTabs(navUser, badges).map(tab => pathname === "/sales/ai" && tab.key === "report"
            ? { key: "ask", label: "שאלו", href: "/sales/ai" } : tab)}
          activeKey={pathname === "/sales/ai" ? "ask" : activeKey}
          onReport={handleReport}
          reportContext={customerRef ? ownMeta?.title ?? null : null}
          canReport={session.canWrite || session.loading}
        />
      ) : null}
    </div>
  );
}

/** Overlays (report / newClient / ask) and the old-hash redirects: mounted once on /sales/*. */
export function SalesExtras({ pathname }: { pathname: string }) {
  return (
    <>
      <HashRedirects pathname={pathname} />
      <Suspense fallback={null}>
        <OverlayHost pathname={pathname} />
      </Suspense>
    </>
  );
}
